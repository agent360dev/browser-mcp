/**
 * One-time star hint in the extension popup.
 * It appears only after a successful connection, and dismissal is stored in
 * chrome.storage.local. The link is the only outbound thing, and nothing is fetched.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const LINK = 'https://github.com/agent360dev/browser-mcp?ref=popup';
const TEKST = 'Browser MCP is free and open source. A GitHub star helps others find it.';

test('popuppen viser den aftalte saetning og kun det link', () => {
  const html = readFileSync(join(rod, 'extension/popup.html'), 'utf8');
  const synlig = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '');
  assert.match(synlig, new RegExp(TEKST.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(html, new RegExp(`href="${LINK.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.match(html, /id="dismissStar"/);
  assert.equal(html.includes('fetch('), false);
  assert.equal(html.includes('google-analytics'), false);
});

function koerPopup(start) {
  const store = {
    mcpConnected: false,
    mcpCount: 0,
    sessions: {},
    actionLog: [],
    starHintDismissed: false,
    ...start,
  };
  const skrevet = [];
  const el = new Map();
  const node = (id) => {
    if (!el.has(id)) {
      const n = {
        id,
        value: '',
        textContent: '',
        innerHTML: id === 'profileNote' ? 'standardtekst' : '',
        className: '',
        lyt: {},
        classList: {
          toggle(navn, til) {
            const har = new Set(n.className.split(/\s+/).filter(Boolean));
            if (til) har.add(navn); else har.delete(navn);
            n.className = [...har].join(' ');
          },
          remove(navn) { this.toggle(navn, false); },
        },
        addEventListener(t, fn) { this.lyt[t] = fn; },
      };
      el.set(id, n);
    }
    return el.get(id);
  };
  const ctx = {
    document: { getElementById: node },
    chrome: {
      runtime: {
        lastError: undefined,
        sendMessage: async (m) => (m.type === 'bmcp_identitet'
          ? { ok: true, instance: '0123456789abcdef', profile: '' }
          : { ok: true }),
      },
      storage: {
        local: {
          get(defaults, cb) {
            const ud = { ...defaults };
            for (const k of Object.keys(ud)) if (k in store) ud[k] = store[k];
            cb(ud);
          },
          set(obj, cb) {
            Object.assign(store, obj);
            skrevet.push(obj);
            if (cb) cb();
          },
        },
      },
      tabs: { get: async () => ({}) },
    },
    navigator: { clipboard: { writeText() {} } },
    setTimeout: () => 0,
    Promise, Date, JSON, Object, String, Array,
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(rod, 'extension/popup.js'), 'utf8'), ctx, { filename: 'popup.js' });
  return { node, store, skrevet };
}

test('hintet vises foerst naar forbindelsen lykkes, og afvisning huskes', () => {
  const kold = koerPopup({ mcpConnected: false });
  assert.equal(kold.node('starHint').className.includes('show'), false, 'vist foer foerste forbindelse');

  const forbundet = koerPopup({ mcpConnected: true, mcpCount: 1 });
  assert.equal(forbundet.node('starHint').className.includes('show'), true);
  forbundet.node('dismissStar').lyt.click();
  assert.equal(forbundet.store.starHintDismissed, true);
  assert.equal(JSON.stringify(forbundet.skrevet), JSON.stringify([{ starHintDismissed: true }]));
  assert.equal(forbundet.node('starHint').className.includes('show'), false);

  const igen = koerPopup({ mcpConnected: true, mcpCount: 1, starHintDismissed: true });
  assert.equal(igen.node('starHint').className.includes('show'), false, 'vist igen efter afvisning');
  assert.equal(igen.skrevet.length, 0, 'en afvist hint maa ikke skrive noget');
});

test('popup.js henter ikke hintet nogen steder fra', () => {
  const js = readFileSync(join(rod, 'extension/popup.js'), 'utf8');
  assert.match(js, /starHintDismissed/);
  const kode = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.equal(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|google-analytics/.test(kode), false);
});
