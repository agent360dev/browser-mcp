import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const digest = value => createHash('sha256').update(value, 'utf8').digest('hex');

export function reasonBreakpoint(extension, manifest, id) {
  const script = manifest.background?.service_worker;
  if (typeof script !== 'string' || script.includes('..') || script.startsWith('/')) return null;
  const source = readFileSync(join(extension, script), 'utf8');
  const lines = source.split('\n');
  const handlers = lines.flatMap((line, index) =>
    /^\s*chrome\.runtime\.onInstalled\.addListener\(async \(detaljer\) => \{\s*$/.test(line) ? [index] : []);
  if (handlers.length !== 1) return null;
  const lineNumber = lines.findIndex((line, index) => index > handlers[0] && index < handlers[0] + 15 &&
    /^\s*if \(detaljer\?\.reason === 'install'\) \{\s*$/.test(line));
  return lineNumber < 0 ? null : { lineNumber, url: `chrome-extension://${id}/${script}`, sha256: digest(source) };
}

export async function observeReason(socket, point, signal) {
  const commands = new Map();
  const breakpoints = new Map();
  let nextId = 0;
  let settle;
  let closed = false;
  const problems = [];
  const result = new Promise(resolve => { settle = resolve; });

  function send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(new Error('Chrome debugger lukket'));
      const id = ++nextId;
      const timer = setTimeout(() => {
        if (commands.delete(id)) reject(new Error(`Chrome debugger timeout: ${method}`));
      }, 10000);
      commands.set(id, response => {
        clearTimeout(timer);
        if (response.error) reject(new Error(`Chrome debugger afviste ${method}`));
        else resolve(response.result);
      });
      try { socket.send(JSON.stringify({ id, method, params, sessionId })); }
      catch { commands.get(id)({ error: true }); commands.delete(id); }
    });
  }

  async function event(message) {
    if (message.method === 'Target.attachedToTarget') {
      const { sessionId, targetInfo, waitingForDebugger } = message.params;
      if (waitingForDebugger && targetInfo.type === 'service_worker' && targetInfo.url === point.url) {
        try {
          await send('Debugger.enable', {}, sessionId);
          const { breakpointId } = await send('Debugger.setBreakpointByUrl', { lineNumber: point.lineNumber, url: point.url }, sessionId);
          breakpoints.set(sessionId, breakpointId);
        } finally {
          await send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
        }
      } else {
        try { if (waitingForDebugger) await send('Runtime.runIfWaitingForDebugger', {}, sessionId); }
        finally { await send('Target.detachFromTarget', { sessionId }); }
      }
    } else if (message.method === 'Debugger.paused') {
      const { sessionId } = message;
      const { hitBreakpoints, callFrames } = message.params;
      try {
        if (breakpoints.get(sessionId) && hitBreakpoints?.includes(breakpoints.get(sessionId)) && callFrames?.[0]) {
          const frame = callFrames[0];
          const { scriptSource } = await send('Debugger.getScriptSource', { scriptId: frame.location.scriptId }, sessionId);
          if (typeof scriptSource !== 'string' || digest(scriptSource) !== point.sha256) return;
          const reply = await send('Debugger.evaluateOnCallFrame', {
            callFrameId: frame.callFrameId, expression: 'detaljer.reason',
            returnByValue: true, throwOnSideEffect: true,
          }, sessionId);
          const reason = reply?.result?.value;
          if (!reply?.exceptionDetails && ['install', 'update', 'chrome_update', 'shared_module_update'].includes(reason)) {
            settle(reason);
          }
        }
      } finally {
        await send('Debugger.resume', {}, sessionId).catch(() => {});
      }
    }
  }

  socket.on('message', data => {
    let message;
    try { message = JSON.parse(String(data)); } catch { return; }
    if (message.id !== undefined) {
      const ready = commands.get(message.id);
      commands.delete(message.id);
      ready?.(message);
    } else {
      // En fejlet kommando afgør ikke målingen. Den gamle worker forsvinder netop under Reload, og dens fejl må ikke
      // lukke for kandidatens senere svar. Kun den læste værdi eller en lukket forbindelse afslutter ventetiden.
      event(message).catch(error => {
        const { targetInfo, waitingForDebugger } = message.params;
        const source = !targetInfo ? 'pauset worker' : waitingForDebugger && targetInfo.url === point.url
          ? 'genstartet worker' : 'anden worker';
        problems.push(`${source}: ${error.message}`);
      });
    }
  });
  const close = () => {
    if (closed) return;
    closed = true;
    problems.push('forbindelsen til debuggeren er lukket');
    signal.removeEventListener('abort', close);
    for (const resolve of commands.values()) resolve({ error: true });
    commands.clear();
    settle(null);
    socket.close();
  };
  socket.on('close', close);
  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    await send('Target.setAutoAttach', {
      autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
      filter: [{ type: 'service_worker' }, { exclude: true }],
    });
    return { result, problems, close };
  } catch (error) {
    close();
    throw error;
  }
}
