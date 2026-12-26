import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';

// Both the real Chrome run and the fake extension use the actual stdio server.
export async function server(env = {}) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../mcp-server/index.js', import.meta.url))], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, BROWSER_MCP_CHECK_NPM: '', BROWSER_MCP_START_CHROME: '',
      BROWSER_MCP_BASE_PORT: '22080', BROWSER_MCP_MAX_PORT: '22084', ...env },
  });
  let log = '', buffer = '', id = 0;
  const pending = new Map();
  child.stderr.on('data', x => { log += x; });
  child.stdin.on('error', () => {});
  const fail = error => { for (const p of pending.values()) p.reject(error); pending.clear(); };
  child.on('error', fail);
  child.on('exit', () => fail(new Error('Server exited: ' + log)));
  child.stdout.on('data', x => {
    buffer += x;
    for (let n; (n = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, n); buffer = buffer.slice(n + 1);
      let r; try { r = JSON.parse(line); } catch { continue; }
      const p = pending.get(r.id);
      if (p) { pending.delete(r.id); r.error ? p.reject(new Error(JSON.stringify(r.error))) : p.resolve(r.result); }
    }
  });
  const send = x => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...x }) + '\n');
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const n = ++id;
    const timer = setTimeout(() => { pending.delete(n); reject(new Error('RPC timeout: ' + method + '\n' + log)); }, 60000);
    pending.set(n, { resolve: r => { clearTimeout(timer); resolve(r); }, reject: e => { clearTimeout(timer); reject(e); } });
    send({ id: n, method, params });
  });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const ended = once(child, 'exit'); child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
    await ended; clearTimeout(timer);
  };
  try {
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fields-test', version: '0' } });
    send({ method: 'notifications/initialized' });
  } catch (e) { await stop(); throw e; }
  const call = async (name, args = {}) => {
    const raw = await rpc('tools/call', { name, arguments: args });
    const text = raw.content.filter(x => x.type === 'text').map(x => x.text).join('\n');
    let json; try { json = JSON.parse(raw.content[0]?.text); } catch {}
    return { raw, text, json };
  };
  return { call, rpc, stop, log: () => log };
}
