/**
 * 9.3: a preload for a REAL server (node --import, or NODE_OPTIONS=--import=<this file>) that swaps two child_process functions
 * for fakes, so a test can switch BROWSER_MCP_START_CHROME on without any program being started:
 *
 *   execFileSync(<ps>, ['-axo', 'pid=,command='])  returns the text in the file FALSK_PS_FIL (every other call goes through unchanged)
 *   spawn(cmd, args, opts)                          starts NOTHING: appends {cmd, args, opts} as one JSON line to FALSK_SPAWN_LOG
 *
 * The server's own `import { spawn } from 'child_process'` sees the fakes because syncBuiltinESMExports() runs before index.js loads.
 * It refuses to load without both variables, so it can never be a half-fake.
 */
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync, readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';

const psFil = process.env.FALSK_PS_FIL;
const logFil = process.env.FALSK_SPAWN_LOG;
if (!psFil || !logFil) throw new Error('falsk-chrome-start.mjs needs FALSK_PS_FIL and FALSK_SPAWN_LOG');

const ekteExecFileSync = cp.execFileSync;
cp.execFileSync = function execFileSync(fil, args, ...rest) {
  if (Array.isArray(args) && args.join(' ') === '-axo pid=,command=') return readFileSync(psFil, 'utf8');
  return ekteExecFileSync.call(this, fil, args, ...rest);
};
cp.spawn = function spawn(cmd, args, opts) {
  appendFileSync(logFil, JSON.stringify({ cmd, args, opts }) + '\n');
  const barn = new EventEmitter();
  barn.unref = () => {};
  return barn;
};
syncBuiltinESMExports();
