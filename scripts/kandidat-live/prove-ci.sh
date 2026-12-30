#!/usr/bin/env bash
# Read exact producer attempts and artifact IDs from one GitHub Actions run.
set -euo pipefail
[[ "$#" == 11 || "$#" == 12 ]] || {
  echo "brug: prove-ci.sh EJER/REPO RUN KONTROL_FORSØG GENNEMGÅET_WORKFLOW_SHA KILDE_SHA ZIP_SHA256 ZIP_FORSØG ZIP_ID LIVE_FORSØG LIVE_ID VERSION [ZIP_MAPPE]" >&2
  exit 2
}
repo=$1 run=$2 attempt=$3 control=$4 source=$5 digest=$6
zip_attempt=$7 zip_id=$8 live_attempt=$9 live_id=${10} version=${11}
[[ "$repo" =~ ^[a-zA-Z0-9._-]+/[a-zA-Z0-9._-]+$ && "$run" =~ ^[1-9][0-9]*$ &&
   "$attempt" =~ ^[1-9][0-9]*$ && "$zip_attempt" =~ ^[1-9][0-9]*$ && "$live_attempt" =~ ^[1-9][0-9]*$ &&
   "$zip_id" =~ ^[1-9][0-9]*$ && "$live_id" =~ ^[1-9][0-9]*$ &&
   "$control" =~ ^[0-9a-f]{40}$ && "$source" =~ ^[0-9a-f]{40}$ && "$digest" =~ ^[0-9a-f]{64}$ &&
   "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
(( zip_attempt <= live_attempt && live_attempt <= attempt ))
root="$(cd "$(dirname "$0")/../.." && pwd)"
git -C "$root" diff --quiet "$control" -- .github/workflows/udgivelse.yml scripts/kandidat-live scripts/kandidat-zip.py \
  scripts/ren-installation-lib.mjs test/flow/parring-chrome.mjs
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
base="repos/$repo/actions"
gh api "$base/runs/$run/attempts/$attempt" > "$tmp/run.json"
ruby -rjson -e '
  run, attempt, control = ARGV
  data = JSON.parse(STDIN.read)
  abort "Forkert run, workflow eller gennemgået revision" unless
    data.values_at("id", "run_attempt", "event", "head_sha") == [run.to_i, attempt.to_i, "workflow_dispatch", control] &&
    data.fetch("path").split("@", 2).first == ".github/workflows/udgivelse.yml"
' "$run" "$attempt" "$control" < "$tmp/run.json"
git -C "$root" show "$control:.github/workflows/udgivelse.yml" > "$tmp/workflow.yml"

download() {
  local id=$1 kind=$2 expected
  gh api "$base/artifacts/$id" > "$tmp/$kind-artifact.json"
  expected="$(ruby -rjson -e '
    digest = JSON.parse(STDIN.read).fetch("digest")
    abort "Ugyldig artefaktdigest" unless digest.match?(/\Asha256:[0-9a-f]{64}\z/)
    puts digest.delete_prefix("sha256:")
  ' < "$tmp/$kind-artifact.json")"
  gh api "$base/artifacts/$id/zip" > "$tmp/$kind.zip"
  printf '%s  %s\n' "$expected" "$tmp/$kind.zip" | shasum -a 256 -c -
}
download "$zip_id" indsendelse
download "$live_id" live
for scenario in frisk reload cli; do
  unzip -p "$tmp/live.zip" "$scenario.ndjson" > "$tmp/$scenario.ndjson"
done
unzip -p "$tmp/live.zip" producent.txt > "$tmp/live-producent.txt"
unzip -p "$tmp/indsendelse.zip" producent.txt > "$tmp/zip-producent.txt"
unzip -p "$tmp/indsendelse.zip" zip-bevis.json > "$tmp/zip-bevis.json"
zip_file="agent360-browser-mcp-$version.zip"
unzip -p "$tmp/indsendelse.zip" "$zip_file" > "$tmp/submission.zip"
candidate_attempt="$(sed -n '2p' "$tmp/zip-producent.txt")"
[[ "$candidate_attempt" =~ ^[1-9][0-9]*$ ]]
(( candidate_attempt <= zip_attempt ))
for producer in "$candidate_attempt" "$zip_attempt" "$live_attempt"; do
  if [[ ! -f "$tmp/jobs-$producer.json" ]]; then
    gh api "$base/runs/$run/attempts/$producer/jobs?per_page=100" > "$tmp/jobs-$producer.json"
  fi
done
ruby "$root/scripts/kandidat-live/evidence.rb" "$tmp" "$source" "$digest" "$zip_id" "$run-$live_attempt" "$version" \
  "$control" "$candidate_attempt" "$zip_attempt" "$live_id"
if [[ "$#" == 12 ]]; then
  mkdir "${12}"
  cp "$tmp/submission.zip" "${12}/$zip_file"
fi
