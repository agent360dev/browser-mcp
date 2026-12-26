import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { prove } from './live.mjs';

export const VERIFIER = fileURLToPath(new URL('../kandidat-zip.py', import.meta.url));
const HEX = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const SCENARIOS = ['frisk', 'reload', 'cli'];
const INPUTS = ['repo', 'zip', 'sha256', 'source-sha', 'artifact', 'node-modules', 'base-sha', 'base-node-modules', 'version'];
const hash = data => createHash('sha256').update(data).digest('hex');
export const json = file => JSON.parse(readFileSync(file, 'utf8'));

function stop(message, status = 1) {
  return Object.assign(new Error(message), { status });
}

export function parse(argv) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, options: {
      plan: { type: 'boolean' }, 'live-vindue': { type: 'string' }, 'ci-run': { type: 'string' },
      ...Object.fromEntries(INPUTS.map(key => [key, { type: 'string' }])),
    },
  });
  const [scenario] = positionals;
  if (positionals.length !== 1 || !SCENARIOS.includes(scenario) ||
      [values.plan, values['live-vindue'], values['ci-run']].filter(Boolean).length !== 1) {
    throw stop('brug koer.mjs frisk|reload|cli --plan eller --live-vindue GODKENDT-ID / --ci-run RUN-FORSØG med kandidatinput', 2);
  }
  if (values.plan) return { scenario, plan: true };
  values.version ??= '1.38.0';
  const needsBase = scenario !== 'frisk';
  const paths = ['repo', 'zip', 'node-modules', ...(needsBase ? ['base-node-modules'] : [])];
  if (!/^1\.(?:3[6-9]|[4-9][0-9]|[1-9][0-9]{2,})\.(?:0|[1-9][0-9]*)$/.test(values.version) ||
      !paths.every(key => typeof values[key] === 'string' && isAbsolute(values[key])) ||
      !COMMIT.test(values['source-sha'] ?? '') || !HEX.test(values.sha256 ?? '') ||
      !/^[\w./-]{1,120}$/.test(values['live-vindue'] ?? values['ci-run']) ||
      (values['ci-run'] && !/^\d+-\d+$/.test(values['ci-run'])) || !/^[\w./-]{1,120}$/.test(values.artifact ?? '') ||
      (needsBase && !COMMIT.test(values['base-sha'] ?? ''))) {
    throw stop('kræver absolutte inputstier, fuld kildecommit, zipdigest, artefakt-id, godkendt vindue og 1.35.1-base i reload/cli', 2);
  }
  return { scenario, ...values };
}

function run(cmd, args, env, stage, input) {
  const result = spawnSync(cmd, args, { env, input, timeout: 30000, maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0 || result.error) {
    throw stop(`${stage}: ${result.stderr?.toString().trim() || result.error?.code || result.signal || 'kommando fejlede'}`, result.status ?? 1);
  }
  return result.stdout;
}

function git(repo, args, env) {
  return run('/usr/bin/git', ['-C', repo, ...args], env, 'Git-kilde');
}

export function bind(ctx, dir, env) {
  const ext = join(dir, 'extension');
  const output = run('python3', ['-IB', VERIFIER, 'verify', '--repo', ctx.repo,
    '--source-sha', ctx['source-sha'], '--version', ctx.version, '--zip', ctx.zip,
    '--sha256', ctx.sha256, '--artifact', ctx.artifact, '--extract', ext], env, 'Zipverifier');
  const proof = JSON.parse(output);
  if (proof.sha256 !== ctx.sha256 || proof.version !== ctx.version || proof.source_sha !== ctx['source-sha'] ||
      proof.artifact !== ctx.artifact || proof.zip !== basename(ctx.zip) || !Number.isSafeInteger(proof.bytes) ||
      proof.bytes <= 0 || proof.file_parity !== 'verified' || proof.live !== 'unmeasured' ||
      proof.extract !== realpathSync(ext) || json(join(ext, 'manifest.json')).version !== proof.version) {
    throw stop('zipverifierens bevis matcher ikke kandidatinput og udpakning');
  }
  return proof;
}

export function fileParity(actual, expected) {
  function contents(root) {
    const output = new Map();
    function visit(relative = '') {
      for (const name of readdirSync(join(root, relative))) {
        const path = join(relative, name);
        const info = lstatSync(join(root, path));
        if (info.isDirectory()) visit(path);
        else if (info.isFile()) output.set(path, hash(readFileSync(join(root, path))));
        else throw stop('filparitet: forventede almindelige filer og mapper');
      }
    }
    if (!lstatSync(root).isDirectory()) throw stop('filparitet: forventede en almindelig rodmappe');
    visit();
    return output;
  }
  const left = contents(actual);
  const right = contents(expected);
  return left.size === right.size && [...right].every(([path, digest]) => left.get(path) === digest);
}

function snapshot(ctx, dir, env, label, sha, modules, version, withBase) {
  const root = join(dir, label);
  mkdirSync(root);
  const args = ['archive', '--format=tar', sha, 'mcp-server'];
  if (withBase) args.push('extension');
  const archive = git(ctx.repo, args, env);
  run('/usr/bin/tar', ['-xf', '-', '-C', root], env, 'Git-udpakning', archive);
  const server = join(root, 'mcp-server');
  if (json(join(server, 'package.json')).version !== version ||
      (withBase && json(join(root, 'extension/manifest.json')).version !== version)) {
    throw stop(`${label}: den frosne kilde har forkert server- eller manifestversion`);
  }
  if (!lstatSync(modules).isDirectory() || !lstatSync(join(server, 'package-lock.json')).isFile()) {
    throw stop(`${label}: kræver klargjort, godkendt node_modules til commitens package-lock`);
  }
  const deps = join(server, 'node_modules');
  cpSync(modules, deps, { recursive: true, verbatimSymlinks: true });
  const lock = json(join(server, 'package-lock.json'));
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path || entry.optional) continue;
    const installed = realpathSync(join(server, path));
    if (!installed.startsWith(deps + '/') || json(join(installed, 'package.json')).version !== entry.version) {
      throw stop(`${label}: installeret afhængighed afviger fra commitens package-lock (${path})`);
    }
  }
  return { server, extension: join(root, 'extension'), version };
}

function prepare(ctx, dir, env, proof) {
  const candidate = snapshot(ctx, dir, env, 'kandidat', proof.source_sha, ctx['node-modules'], proof.version, false);
  if (ctx.scenario === 'cli' && !fileParity(join(candidate.server, 'extension'), proof.extract)) {
    throw stop('CLI: serverpakkens extension/ afviger fra indsendelseszippen');
  }
  const base = ctx.scenario === 'frisk' ? null :
    snapshot(ctx, dir, env, 'basis', ctx['base-sha'], ctx['base-node-modules'], '1.35.1', true);
  return { candidate, base };
}

export async function orchestrate(ctx, {
  root = tmpdir(), bindZip = bind, stage = prepare, browser = prove, fixture = false, log = console.log,
} = {}) {
  const dir = realpathSync(mkdtempSync(join(root, 'bmcp-52-')));
  const home = join(dir, 'home');
  mkdirSync(home, { mode: 0o700 });
  const env = {
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', LANG: 'en_US.UTF-8', HOME: home, USERPROFILE: home,
    TMPDIR: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  };
  const record = (step, details = {}) => log(JSON.stringify({
    time: new Date().toISOString(), scenario: ctx.scenario, window: ctx['live-vindue'], ciRun: ctx['ci-run'],
    candidateSha256: ctx.sha256, mode: fixture ? 'fixture' : 'live', step, ...details,
  }));
  try {
    record('start', { status: 'UMÅLT', source: ctx['source-sha'], base: ctx['base-sha'] });
    const proof = bindZip(ctx, dir, env);
    record('zipbinding', { proof });
    const runtime = stage(ctx, dir, env, proof);
    const result = await browser({ ctx, dir, env, proof, ...runtime, record, fileParity });
    const complete = result?.complete === true;
    record('resultat', { status: !fixture && complete ? 'BESTÅET' : 'UMÅLT', detail: result?.detail });
    return complete;
  } catch (error) {
    record('stop', { status: 'FEJL', detail: String(error.message).replace(/[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){2}/g, 'XXXX-XXXX-XXXX') });
    throw error;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let ctx;
  try { ctx = parse(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = error.status ?? 2; }
  if (ctx?.plan) console.log(`PLAN ${ctx.scenario} · UMÅLT · se KOERSEL.md`);
  if (ctx && !ctx.plan) orchestrate(ctx).then(complete => { if (!complete) process.exitCode = 3; })
    .catch(error => { process.exitCode = error.status ?? 1; });
}
