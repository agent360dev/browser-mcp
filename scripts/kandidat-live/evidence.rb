require 'digest'
require 'json'
require 'time'
require 'yaml'

def check(condition, message)
  raise ArgumentError, message unless condition
end

def read_json(path)
  JSON.parse(File.read(path))
end

def workflow_gate(path)
  jobs = YAML.safe_load(File.read(path)).fetch('jobs')
  reachable = []
  visit = lambda do |id|
    return if reachable.include?(id)

    reachable << id
    Array(jobs.fetch(id)['needs']).each { |dependency| visit.call(dependency) }
  end
  visit.call('udgiv')
  live = jobs.fetch('kandidat-live')
  release = jobs.fetch('udgiv')
  check(reachable.include?('kandidat-live') &&
    %w[kandidat zip-kontrol].all? { |name| Array(live['needs']).include?(name) },
    'udgiv mangler kandidat-live eller kandidat-livets kilde/zip-afhængighed')
  check(live['permissions'] == {'contents' => 'read'} &&
    !live.key?('environment') && !live.key?('secrets') &&
    !live.to_s.match?(/secrets\.|id-token|github\.token/),
    'kandidat-live skal være et nøglefrit læsejob')
  driver = live.fetch('steps').select { |step| step['id'] == 'live' }
  check(driver.size == 1 && driver.first.values_at('name', 'run', 'shell') ==
    ['Mål kandidatens velkomst, parring, Reload og CLI i installeret Chrome',
      'bash kontrol/scripts/kandidat-live/ci.sh', 'bash'] &&
    !driver.first.key?('if') && !driver.first.key?('continue-on-error') && !live.key?('continue-on-error'),
    'kandidat-live mangler det obligatoriske browserdrivertrin')
  preflight = jobs.fetch('livebevis-kontrol')
  check(Array(release['needs']).include?('livebevis-kontrol') &&
    preflight['permissions'] == {'contents' => 'read', 'actions' => 'read'} &&
    !preflight.key?('environment') && !preflight.key?('continue-on-error'),
    'udgiv mangler læseporten for producentbevis')
  guard = release.fetch('if').delete_prefix('${{').delete_suffix('}}').strip
  gate = "needs.kandidat-live.result == 'success' && needs.kandidat-live.outputs.sha == needs.kandidat.outputs.sha && " \
    "needs.kandidat-live.outputs.sha256 == needs.zip-kontrol.outputs.sha256 && " \
    "needs.kandidat-live.outputs.zip_id == needs.zip-kontrol.outputs.artifact_id && " \
    "needs.kandidat-live.outputs.zip_attempt == needs.zip-kontrol.outputs.attempt && " \
    "needs.livebevis-kontrol.result == 'success'"
  prefix = "!inputs.kun_kandidat && #{gate} && "
  check(!live.key?('if') && guard.start_with?(prefix) &&
    guard.delete_prefix(prefix).split(' && ').grep(/\|\|/).all? { |term| term.start_with?('(') && term.end_with?(')') },
    'udgiv kræver ikke samme beståede livejob, commit og zipdigest')
end

def observations(directory, sha, digest, artifact, run, version)
  %w[frisk reload cli].each do |scenario|
    rows = File.readlines(File.join(directory, "#{scenario}.ndjson"), chomp: true).map { |line| JSON.parse(line) }
    check(!rows.empty? && rows.all? { |row| row['scenario'] == scenario && row['mode'] == 'live' &&
      row['ciRun'] == run && row['candidateSha256'] == digest }, "#{scenario}: manglende CI-binding eller syntetiske data")

    read = lambda do |step|
      matches = rows.select { |row| row['step'] == step }
      check(matches.size == 1, "#{scenario}: mangler entydig observation for #{step}")
      matches.first
    end
    check(rows.first == read.call('start') && rows.last == read.call('resultat') &&
      rows.first['source'] == sha && rows.last['status'] == 'BESTÅET' &&
      rows.none? { |row| row['step'] == 'stop' }, "#{scenario}: manglende faktisk bestået resultat")
    zip = read.call('zipbinding').fetch('proof')
    check(zip.values_at('artifact', 'source_sha', 'sha256', 'version', 'file_parity') ==
      [artifact, sha, digest, version, 'verified'] && zip['bytes'].is_a?(Integer) && zip['bytes'] > 0,
      "#{scenario}: zipbinding afviger")
    load = read.call('indlæs')
    check(load['build'].match?(/\AChrome\/\d+(?:\.\d+){3}\z/) &&
      load['method'] == 'Extensions.loadUnpacked', "#{scenario}: installeret Chrome og automatisk indlæsning er umålt")
    # The candidate pairs by itself in the fresh profile; the 1.35.0 base in the two upgrade scenarios is paired with the code.
    paired = scenario == 'frisk' ? ['self-paired', 'Connected'] : ['pairing-needed', 'Paired.']
    check(read.call('parring').values_at('before', 'popup') == paired &&
      read.call('foerste-kald').values_at('ok', 'fixtureDocument') == [true, true],
      "#{scenario}: parring eller første kald er umålt")
    if scenario == 'frisk'
      welcome = read.call('velkomst')
      check(welcome.values_at('url', 'visible') == ['https://browsermcp.dev/welcome/', true] &&
        welcome['title'].is_a?(String) && !welcome['title'].empty? &&
        read.call('indlæst')['version'] == version &&
        read.call('server').values_at('entry', 'version') == ['index.js', version],
        'frisk: velkomst eller kandidatens worker/server er umålt')
    else
      first = read.call('foerste-kald-efter')
      upgrade = read.call('opgradering-efter')
      check(first['ok'] == true &&
        upgrade.values_at('version', 'profilePreserved', 'welcomeTabs') == [version, true, 0] &&
        read.call('opgradering-velkomst').values_at('status', 'welcomeTabs') == ['MÅLT', 0],
        "#{scenario}: kandidatens profil, første kald eller velkomst er umålt")
      if scenario == 'reload'
        check(first['sessionRestored'] == true &&
          read.call('reload-onInstalled').values_at('status', 'reason') == ['MÅLT', 'update'],
          'reload: session eller onInstalled reason=update er umålt')
      else
        servers = rows.select { |row| row['step'] == 'server' }
        check(servers.any? { |row| row.values_at('entry', 'version', 'port') == ['bin/cli.js', version, 9878] } &&
          read.call('CLI-disk').values_at('before', 'after', 'fileParity') == ['1.35.0', version, true] &&
          read.call('CLI-indlaest-efter').values_at('status', 'version') == ['MÅLT', version],
          'cli: kandidatens CLI, worker eller zipparitet er umålt')
        before = read.call('CLI-anden-session-foer')
        after = read.call('CLI-anden-session')
        check(before.values_at('port', 'stored', 'visible', 'callable') == [9877, true, true, true] &&
          before.values_at('pid', 'port', 'tab') == after.values_at('pid', 'port', 'tab') &&
          after['processAlive'] == true && before['pid'].is_a?(Integer) &&
          servers.any? { |row| row.values_at('entry', 'version', 'port', 'pid') == ['index.js', '1.35.0', 9877, before['pid']] },
          'cli: den samme levende 1.35-klient er umålt')
        completed = after.values_at('firstCallOk', 'firstCallOutcome') == [true, 'ok']
        kept = completed && after.values_at('outcome', 'preserved', 'stored', 'visible', 'callable') ==
          ['BEVARET', true, true, true, true]
        lost = completed && version == '1.36.0' &&
          after.values_at('outcome', 'preserved', 'stored', 'callable') == ['TAB OBSERVERET', false, false, false] &&
          [true, false].include?(after['visible'])
        check((kept || lost) && upgrade['otherSessionAndTabPreserved'] == after['preserved'],
          'cli: den anden sessions udfald er umålt')
      end
    end
  end
end

def official_job(directory, name, run, attempt, control)
  jobs = read_json(File.join(directory, "jobs-#{attempt}.json")).fetch('jobs')
  matches = jobs.select { |job| job['name'] == name }
  check(matches.size == 1 && matches.first.values_at('run_id', 'run_attempt', 'head_sha', 'status', 'conclusion') ==
    [run.to_i, attempt.to_i, control, 'completed', 'success'],
    "GitHub Actions dokumenterer ikke bestået #{name} fra forsøg #{attempt}")
  matches.first
end

def successful_step(job, name)
  matches = job.fetch('steps').select { |step| step['name'] == name }
  check(matches.size == 1 && matches.first.values_at('status', 'conclusion') == ['completed', 'success'],
    "GitHub Actions dokumenterer ikke bestået trin #{name}")
  matches.first
end

def artifact_producer(directory, kind, id, name, run, control, step)
  artifact = read_json(File.join(directory, "#{kind}-artifact.json"))
  check(artifact.values_at('id', 'name', 'expired') == [id.to_i, name, false] &&
    artifact.dig('workflow_run', 'id') == run.to_i && artifact.dig('workflow_run', 'head_sha') == control,
    "#{kind}: artefaktets id, navn, revision eller run afviger")
  created = Time.iso8601(artifact.fetch('created_at'))
  check(created.between?(Time.iso8601(step.fetch('started_at')), Time.iso8601(step.fetch('completed_at'))),
    "#{kind}: artefaktet er ikke oprettet under det officielle uploadtrin")
end

def producers(directory, sha, digest, zip_id, run, version, control, candidate_attempt, zip_attempt, live_id)
  run_id, live_attempt = run.split('-')
  check(control.match?(/\A[0-9a-f]{40}\z/) &&
    [candidate_attempt, zip_attempt, live_id].all? { |value| value.match?(/\A[1-9]\d*\z/) } &&
    candidate_attempt.to_i <= zip_attempt.to_i && zip_attempt.to_i <= live_attempt.to_i,
    'producentforsøg eller gennemgået revision afviger')
  workflow_gate(File.join(directory, 'workflow.yml'))
  candidate = official_job(directory, 'kandidat', run_id, candidate_attempt, control)
  successful_step(candidate, 'hele testsuiten (exitkoden er jobbets resultat)')
  zip_job = official_job(directory, 'zip-kontrol', run_id, zip_attempt, control)
  successful_step(zip_job, 'Byg og verificer indsendelseszip (kun filparitet)')
  zip_upload = successful_step(zip_job, 'Gem den verificerede zip til kandidatprøven')
  live = official_job(directory, 'kandidat-live', run_id, live_attempt, control)
  driver = successful_step(live, 'Mål kandidatens velkomst, parring, Reload og CLI i installeret Chrome')
  live_upload = successful_step(live, 'Gem kandidatens browserobservationer')
  check(driver.fetch('number') < live_upload.fetch('number'), 'livebevis blev gemt før browserdriveren')
  zip_name = "indsendelse-#{sha}-#{zip_attempt}"
  artifact_producer(directory, 'indsendelse', zip_id, zip_name, run_id, control, zip_upload)
  artifact_producer(directory, 'live', live_id, "kandidat-live-#{run}", run_id, control, live_upload)
  check(File.readlines(File.join(directory, 'zip-producent.txt'), chomp: true) ==
    ["#{run_id}-#{zip_attempt}", candidate_attempt, control] &&
    File.readlines(File.join(directory, 'live-producent.txt'), chomp: true) == [run, zip_attempt, zip_id, control],
    'producentmetadata i de to artefakter afviger')
  proof = read_json(File.join(directory, 'zip-bevis.json'))
  check(proof.values_at('artifact', 'source_sha', 'sha256', 'version', 'file_parity') ==
    [zip_name, sha, digest, version, 'verified'] &&
    Digest::SHA256.file(File.join(directory, 'submission.zip')).hexdigest == digest,
    'indsendelsens ZIP-proveniens eller digest afviger')
end

begin
  directory, sha, digest, artifact, run, version, *provenance = ARGV
  check([6, 10].include?(ARGV.length) && sha.match?(/\A[0-9a-f]{40}\z/) &&
    digest.match?(/\A[0-9a-f]{64}\z/) && artifact.match?(/\A[1-9]\d*\z/) && run.match?(/\A[1-9]\d*-[1-9]\d*\z/),
    'brug evidence.rb LOGMAPPE KILDE_SHA ZIP_SHA256 ZIP_ARTEFAKT_ID RUN-LIVEFORSØG VERSION [KONTROL_SHA KANDIDATFORSØG ZIPFORSØG LIVE_ID]')
  producers(directory, sha, digest, artifact, run, version, *provenance) unless provenance.empty?
  observations(directory, sha, digest, artifact, run, version)
  puts provenance.empty? ? 'Kandidatens browserobservationer er valideret' : "5.2 CI-livebevis verificeret for #{sha} / #{digest}"
rescue StandardError => error
  abort "5.2 RØD · #{error.message}"
end
