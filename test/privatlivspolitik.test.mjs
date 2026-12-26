/**
 * Privatlivspolitikken (docs/privacy.html) skal sige det samme som koden - R129 (Astra + Opus) og R129b.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROD } from './hjaelp/udvidelses-sele.mjs';

// ── Privatlivspolitikken (docs/privacy.html) skal sige det samme som koden ────

test('privatlivspolitikken: historik, tilladelser, agentens JavaScript, dialogen og Limited Use', () => {
  const html = readFileSync(join(ROD, 'docs/privacy.html'), 'utf8');
  const tekst = html.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  // R129 (Astra + Opus): list_tabs sender sessionens fanes adresser og titler til AI-klienten (background.js, case 'list_tabs').
  assert.doesNotMatch(tekst, /No browsing history is collected or sent anywhere/);
  assert.match(tekst, /does not read Chrome's history/);
  assert.match(tekst, /browser_list_tabs[^.]*addresses and titles/);
  // activeTab er fjernet fra manifestet og maa ikke staa i listen.
  assert.doesNotMatch(tekst, /activeTab/);
  // Agentens JavaScript: kun gennem Debugger API, i sessionens faner.
  assert.match(tekst, /browser_execute_script[^.]*browser_select_frame[^.]*Debugger API/);
  assert.match(tekst, /JavaScript your agent sends/);
  // Dialogen: sidens egne lyttere kan se tastetryk.
  assert.match(tekst, /browser_ask_user/);
  assert.match(tekst, /keystrokes/);
  // Googles Limited Use-erklaering, ordret.
  assert.ok(tekst.includes("Browser MCP's use and transfer of user data complies with the Chrome Web Store User Data Policy, including the Limited Use requirements."),
    'Limited Use-erklaeringen mangler eller er omformuleret');
  assert.match(tekst, /Last updated: December 26, 2026/);
  // 1.31: profilnavnet og installations-id'et gaar med i browser_about og profile-*-svarene (mcp-server/index.js, browser_about).
  assert.match(tekst, /name you give a Chrome profile[^.]*installation id[^.]*browser_about[^.]*profile-\*[^.]*reach your AI client/);
  // Ingen tilladelse paa listen, som manifestet ikke har - og ingen fra manifestet mangler.
  const m = JSON.parse(readFileSync(join(ROD, 'extension/manifest.json'), 'utf8'));
  const afsnit = html.slice(html.indexOf('<h2>Permissions</h2>'), html.indexOf('<h2>Open Source</h2>'));
  const naevnt = new Set([...afsnit.matchAll(/<strong>([^<]+)<\/strong>/g)].flatMap((x) => x[1].split(/,\s*/)).map((s) => s.replace(/&lt;|&gt;/g, (e) => (e === '&lt;' ? '<' : '>')).replace(/ \(host permission\)/, '').trim()));
  for (const p of [...m.permissions, ...m.host_permissions]) assert.ok(naevnt.has(p), `politikken naevner ikke ${p}`);
  for (const p of naevnt) assert.ok([...m.permissions, ...m.host_permissions].includes(p), `politikken naevner ${p}, som manifestet ikke har`);
});

// ── D99-J: parringssaetningen i privatlivspolitikken (Gustavs ordlyd, 21/12-2026, kort BMCP-137-PRIVATLIV-PARRING) ──

// 1.35.1: parring uden kode. Ordlyden er docs/privacy.html's (godkendt paa 1.35.1's jura-kort, commit 5231aca2).
const PARRING_NY = 'From version 1.35, the localhost WebSocket bridge only works with a Browser MCP server you have paired with: from 1.35.1 the server reads a one-time secret from the extension\'s storage files on your computer (otherwise you paste a one-time code into the extension), and both sides then prove a shared key on every connection.';
const PARRING_REST = 'Software that already runs as you on your computer can still read that key, so the extension is only as private as your computer. Browser MCP never exposes this bridge beyond <code>localhost</code>, and the bridge itself sends nothing off your machine. If you share your computer with untrusted software, disable or remove the extension when you are not using it.';

test('privatlivspolitikken PP1: afsnittet om parringen er Gustavs godkendte saetning + den uaendrede rest', () => {
  const html = readFileSync(join(ROD, 'docs/privacy.html'), 'utf8');
  const afsnit = [...html.matchAll(/<p>(From version 1\.35[\s\S]*?)<\/p>/g)];
  assert.equal(afsnit.length, 1, 'praecis ét afsnit skal begynde "From version 1.35"');
  assert.equal(afsnit[0][1].replace(/\s+/g, ' ').trim(), `${PARRING_NY} ${PARRING_REST}`);
});

test('privatlivspolitikken PP2: den gamle kode-indsaetnings-saetning staar ikke laengere paa siden', () => {
  const html = readFileSync(join(ROD, 'docs/privacy.html'), 'utf8').replace(/\s+/g, ' ');
  assert.equal(html.split('the first time, you paste a one-time code into the extension').length - 1, 0);
});
