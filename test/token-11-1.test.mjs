import './token-11-1-mirrors.mjs';
// Copy this file and token-11-1-fixture.json into test/.
// This measures the actual exported and served definitions, without a model or network service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { TOOLS } from '../mcp-server/tools.js';

const baseline = JSON.parse(readFileSync(new URL('./token-11-1-fixture.json', import.meta.url), 'utf8'));
const strip = (v) => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'description').map(([k, x]) => [k, strip(x)])) : v;
const count = (list) => JSON.stringify(list.map(t => {
  const { title, ...hints } = t.annotations;
  return { ...t, annotations: hints };
})).length;
function descriptions(value) {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => key === 'description' ? [child] : descriptions(child));
}
function contract(list) {
  assert.deepEqual(strip(list), baseline.contract, 'names, order, annotations and every schema property must stay unchanged');
}
function safety(list) {
  assert.equal(Object.values(baseline.security).flat().length, 157, 'the locked safety list must not be thinned');
  for (const [name, phrases] of Object.entries(baseline.security)) {
    const text = descriptions(list.find(t => t.name === name)).join('\n');
    for (const phrase of phrases) assert.ok(text.includes(phrase), `${name}: missing locked phrase: ${phrase}`);
  }
}

test('11.1: all 51 definitions fit in 56,000 characters, excluding display titles only', (t) => {
  t.diagnostic(`${TOOLS.length} tools; ${count(TOOLS)} counted characters; ${JSON.stringify(TOOLS).length} with display titles`);
  assert.equal(TOOLS.length, 51);
  assert.ok(count(TOOLS) <= 56000, `${count(TOOLS)} > 56000`);
});
test('11.1: shortening changes no interface or annotation', () => contract(TOOLS));
test('11.1: all 157 locked phrases remain in the same tool', () => safety(TOOLS));
test('11.1: no tool or parameter loses its description', () => {
  function walk(now, old, path = '') {
    if (!old || typeof old !== 'object') return;
    for (const [key, value] of Object.entries(old)) {
      if (key === 'description') continue;
      if (key === 'properties') for (const name of Object.keys(value)) {
        // 10.9 spelled out the fields of one cookie object. They are the tool's own fields, and those are the ones described.
        if (path === 'browser_set_cookies.inputSchema.properties.cookies.items') {
          assert.ok(TOOLS.find(t => t.name === 'browser_set_cookies').inputSchema.properties[name].description?.trim(), `cookie field ${name} has no description`);
          continue;
        }
        assert.ok(now[key][name].description?.trim(), `${path}.${name} has no description`);
      }
      if (value && typeof value === 'object') walk(now[key], value, `${path}.${key}`);
    }
  }
  TOOLS.forEach((tool, i) => {
    assert.ok(tool.description?.trim().length >= 25, tool.name);
    walk(tool, baseline.contract[i], tool.name);
  });
});
test('11.1: guards reject deleting tools, changing nested schemas and losing each safety phrase', () => {
  assert.throws(() => contract(TOOLS.slice(1)));
  const changed = structuredClone(TOOLS);
  changed.find(t => t.name === 'browser_batch').inputSchema.properties.steps.items.required = [];
  assert.throws(() => contract(changed));
  for (const [name, phrases] of Object.entries(baseline.security)) for (const phrase of phrases) {
    const changed = structuredClone(TOOLS);
    const target = changed.find(t => t.name === name);
    const remove = (value) => {
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) {
        if (key === 'description') value[key] = child.split(phrase).join('');
        else remove(child);
      }
    };
    remove(target);
    assert.throws(() => safety(changed), undefined, `${name}: guard accepted loss of ${phrase}`);
  }
});
test('11.1: the real MCP server sends exactly these definitions on tools/list', async () => {
  const home = mkdtempSync(join(tmpdir(), 'token-11-1-'));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../mcp-server/index.js', import.meta.url))], {
    cwd: home, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOME: home, USERPROFILE: home,
      BROWSER_MCP_BASE_PORT: process.env.BROWSER_MCP_BASE_PORT || '22150',
      BROWSER_MCP_MAX_PORT: process.env.BROWSER_MCP_MAX_PORT || '22154',
      BROWSER_MCP_CHECK_NPM: '0', BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '',
      BROWSER_MCP_EXTENSION_ID: '', BROWSER_MCP_REMOTE_SESSION: '' },
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const closed = once(child, 'close');
  try {
    const result = await new Promise((resolve, reject) => {
      let buffer = '';
      const timer = setTimeout(() => reject(new Error(`tools/list timed out: ${stderr}`)), 15000);
      const finish = (error, value) => { clearTimeout(timer); error ? reject(error) : resolve(value); };
      child.once('error', error => finish(error));
      child.once('exit', code => finish(new Error(`server exited ${code}: ${stderr}`)));
      child.stdout.on('data', chunk => {
        buffer += chunk;
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          let message; try { message = JSON.parse(line); } catch { continue; }
          if (message.id === 2) finish(null, message);
        }
      });
      for (const message of [
        { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'token-11-1', version: '1' } } },
        { method: 'notifications/initialized' },
        { id: 2, method: 'tools/list', params: {} },
      ]) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    });
    assert.ok(!result.error, JSON.stringify(result.error));
    assert.deepEqual(result.result.tools, TOOLS, 'wire definitions must match the measured module exactly');
  } finally {
    child.kill('SIGKILL');
    await closed;
    rmSync(home, { recursive: true, force: true });
  }
});
