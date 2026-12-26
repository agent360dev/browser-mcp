// 9.1: reports land filled in on GitHub's issue form.
//
// GitHub issue forms (.github/ISSUE_TEMPLATE/*.yml) read only their own field ids from the query string, plus template,
// title and labels. The server used to add the report as `&body=`, which a form ignores: 0 of 43 issues carried the
// diagnosis (FUND-S5, finding 4). This file builds the links the two tools return (browser_about and
// browser_provide_feedback) and requires that every query key is the id of a field in the form's .yml - read from the
// files, never copied here - and that the report's text is in one of them.
//
// ROD can point at another tree with the same layout (mcp-server/index.js and .github/), so the test can be run
// against the old file: ISSUE_LINK_ROD=.sv-foer node --test ../test/issue-link-felter.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const repoRod = dirname(dirname(fileURLToPath(import.meta.url)));
const rod = process.env.ISSUE_LINK_ROD ? resolve(repoRod, process.env.ISSUE_LINK_ROD) : repoRod;
const kilde = readFileSync(join(rod, 'mcp-server/index.js'), 'utf8');

const REPO_URL = 'https://github.com/agent360dev/browser-mcp';
const SKABELONER = { wish: 'wish.yml', use_case: 'use-case.yml', bug: 'bug.yml' };
const ALTID_TILLADT = new Set(['template', 'title', 'labels']);

// The ids of the form: every `id:` line in the .yml (the `markdown` blocks have none).
function formularIder(fil) {
  const yml = readFileSync(join(rod, '.github/ISSUE_TEMPLATE', fil), 'utf8');
  return new Set([...yml.matchAll(/^\s*id:\s*([\w-]+)\s*$/gm)].map((m) => m[1]));
}

function udtraek(navn) {
  const start = kilde.search(new RegExp(`(?:async )?function ${navn}\\(`));
  if (start === -1) return null;
  let dybde = 0, i = kilde.indexOf('{', start);
  for (; i < kilde.length; i++) {
    if (kilde[i] === '{') dybde++;
    else if (kilde[i] === '}' && --dybde === 0) break;
  }
  return kilde.slice(start, i + 1);
}
const konstant = (navn) => kilde.match(new RegExp(`^const ${navn} = [\\s\\S]*?^\\};?$|^const ${navn} = [^\\n]*;$`, 'm'))?.[0] ?? '';

// The real code of the three functions and what they use; the rest of the server is replaced by fixed stand-ins.
const dele = [
  'skaerTegn', 'rensFritekst', 'fingeraftryk', 'afkortUrl', 'cmpVersion', 'rapportFelter', 'issueLink', 'handleAbout', 'handleProvideFeedback',
].map(udtraek).filter(Boolean);
const FORMULAR_FELTER = konstant('FORMULAR_FELTER');
const MAKS_ISSUE_LINK = kilde.match(/^const MAKS_ISSUE_LINK = \d+;$/m)?.[0] ?? '';

const fabrik = new Function(
  'PKG_VERSION', 'REPO_URL', 'ISSUE_TEMPLATES', 'process',
  `const setteFingeraftryk = new Set();
   const FEEDBACK_LOG = '/attrap/feedback.jsonl';
   const standardBane = { activePort: 9876 };
   const GAMMEL_GRUND_PARRET = '', GAMMEL_GRUND_VENTER = '';
   const npmLatestVersion = async () => null;
   const aabneForbindelser = () => [], liveConnections = () => [], distinctExtensions = () => [];
   const activeConnection = () => null, forbindelsesAdvarsel = () => null, profilDiagnose = () => null;
   const parring = { uparredeKlare: () => [], udenTilbud: () => [], afviste: () => [], lager: { maskinenHarParret: () => false } };
   const skrivTilLogbog = () => ({ logged: false });
   const installationer = () => [], installationsNote = () => '', parringsOversigt = () => ({}), partitionsListe = () => [];
   ${FORMULAR_FELTER}
   ${MAKS_ISSUE_LINK}
   ${dele.join('\n\n')}
   return { handleAbout, handleProvideFeedback, issueLink: typeof issueLink === 'function' ? issueLink : null };`,
);
const server = fabrik('1.36.1', REPO_URL, SKABELONER, { platform: 'darwin', arch: 'arm64', version: 'v22.0.0' });

const about = (args) => JSON.parse(server.handleAbout(args).content[0].text).submit_url;
const feedback = async (args) => JSON.parse((await server.handleProvideFeedback(args)).content[0].text).submit_url;
const noegler = (url) => [...new URL(url).searchParams.keys()];

// Every link the two tools can build, with a report in every part.
const rapport = {
  what_happened: 'browser_click landed on the wrong button\nsecond line of detail',
  tool: 'browser_click', url: 'https://eksempel.dk/side?token=x', attempted: 'text= selector, then a css selector', worked: 'browser_click_xy on the centre',
};
async function alleLinks() {
  const links = [];
  for (const [intent, fil] of Object.entries(SKABELONER)) {
    links.push({ fil, hvor: `browser_about intent=${intent}`, url: about({ intent, title: 'A title', body: 'A body with details' }) });
  }
  for (const [kind, fil] of [['blocked', 'bug.yml'], ['broken', 'bug.yml'], ['missing', 'bug.yml'], ['wish', 'wish.yml'], ['use_case', 'use-case.yml']]) {
    links.push({ fil, hvor: `browser_provide_feedback kind=${kind}`, url: await feedback({ ...rapport, kind }) });
  }
  return links;
}

test('the form ids are read from the .yml files, and every form has some', () => {
  for (const fil of Object.values(SKABELONER)) {
    assert.ok(formularIder(fil).size >= 4, `${fil}: fewer than four ids found - the reader is wrong`);
  }
  assert.ok(formularIder('bug.yml').has('actual') && formularIder('wish.yml').has('what') && formularIder('use-case.yml').has('how'));
});

test('every query key in a link the server builds is template, title, labels or an id in the form', async () => {
  for (const { fil, hvor, url } of await alleLinks()) {
    const ider = formularIder(fil);
    const u = new URL(url);
    assert.equal(u.searchParams.get('template'), fil, hvor);
    for (const nogle of noegler(url)) {
      assert.ok(ALTID_TILLADT.has(nogle) || ider.has(nogle),
        `${hvor}: "${nogle}" is not an id in ${fil} (${[...ider].join(', ')}) - GitHub ignores it, so the text is lost`);
    }
  }
});

test('the text of the report ends up in a field of the form, not only in the title', async () => {
  for (const { fil, hvor, url } of await alleLinks()) {
    const u = new URL(url);
    const ider = formularIder(fil);
    const felter = [...u.searchParams].filter(([nogle]) => ider.has(nogle));
    assert.ok(felter.length >= 1, `${hvor}: no field of ${fil} is filled in`);
  }
  const bug = new URL(await feedback({ ...rapport, kind: 'broken' }));
  assert.match(bug.searchParams.get('actual'), /browser_click landed on the wrong button/);
  assert.match(bug.searchParams.get('actual'), /What worked: browser_click_xy on the centre/);
  assert.match(bug.searchParams.get('reproduce'), /Tool: `browser_click`/);
  assert.match(bug.searchParams.get('reproduce'), /URL: https:\/\/eksempel\.dk\/side$/m, 'the query string is cut off, as in the local log');
  assert.match(bug.searchParams.get('reproduce'), /Already tried: text= selector/);
  assert.equal(bug.searchParams.get('version'), '1.36.1');
  assert.equal(bug.searchParams.get('os'), 'macOS');
  assert.match(bug.searchParams.get('logs'), /"mcp_server_version": "1\.36\.1"/);
  assert.ok(!bug.searchParams.has('expected'), 'what the user expected is not known to the server and is not invented');
  const wish = new URL(about({ intent: 'wish', title: 'Support hCaptcha v3', body: 'Solve the invisible challenge' }));
  assert.equal(wish.searchParams.get('what'), 'Solve the invisible challenge');
  assert.equal(wish.searchParams.get('title'), 'Support hCaptcha v3');
  const brug = new URL(about({ intent: 'use_case', title: 'CRM list from my own connections', body: 'navigate, read, filter' }));
  assert.equal(brug.searchParams.get('name'), 'CRM list from my own connections');
  assert.equal(brug.searchParams.get('how'), 'navigate, read, filter');
});

test('the os is one of the form\'s own dropdown options, or it is left out', async () => {
  const yml = readFileSync(join(rod, '.github/ISSUE_TEMPLATE/bug.yml'), 'utf8');
  const valg = [...yml.slice(yml.indexOf('id: os')).matchAll(/^\s+- ([A-Za-z]+)\s*$/gm)].map((m) => m[1]);
  assert.ok(valg.includes('macOS'), 'the options of the os dropdown were not found');
  const os = new URL(await feedback(rapport)).searchParams.get('os');
  assert.ok(os === null || valg.includes(os), `"${os}" is not one of ${valg.join(', ')}`);
});

test('issueLink drops keys the form does not have, and empty values', () => {
  assert.ok(server.issueLink, 'issueLink() does not exist');
  const url = server.issueLink('bug.yml', { actual: 'it broke', body: 'x', whatever: 'y', logs: '', reproduce: '   ', version: null }, { title: 'T' });
  assert.deepEqual(noegler(url), ['template', 'title', 'actual']);
  const enLinje = server.issueLink('use-case.yml', { name: 'a\nb\n  c' });
  assert.equal(new URL(enLinje).searchParams.get('name'), 'a b c', 'a single-line field has no line breaks');
});

test('&body= stays only as the reserve, for a template the server has no ids for', () => {
  assert.ok(server.issueLink, 'issueLink() does not exist');
  const reserve = new URL(server.issueLink('other.yml', { actual: 'x' }, { title: 'T', reserve: 'the whole text' }));
  assert.equal(reserve.searchParams.get('body'), 'the whole text');
  assert.equal(reserve.searchParams.has('actual'), false);
  const form = new URL(server.issueLink('bug.yml', { actual: 'x' }, { reserve: 'the whole text' }));
  assert.equal(form.searchParams.has('body'), false, 'a form never gets body');
});

test('the link stays under the cap, with whole characters, however long the report is', async () => {
  const lang = '😀'.repeat(600);                                  // 600 characters is the cap per free-text field, 12 characters each once encoded
  const url = await feedback({ what_happened: lang, attempted: lang, worked: lang, tool: 'browser_click', kind: 'broken' });
  assert.ok(url.length <= 7000, `the link is ${url.length} characters`);
  const u = new URL(url);                                          // throws on a half character
  assert.ok(u.searchParams.get('actual').length > 20, 'the main text is still there');
  const lang2 = new URL(about({ intent: 'bug', title: 'x'.repeat(5000), body: 'ø'.repeat(9000) }));
  assert.ok(lang2.href.length <= 7000 + 2000, 'browser_about with a long title and body stays small enough for GitHub');
  assert.ok(lang2.searchParams.get('title').length <= 256);
});

test('browser_about cleans the title and the body as browser_provide_feedback does: no address and no key in the link', () => {
  const noegle = 'sk_live_' + '4eC39HqLyjWDarjtT1zdp7dc';
  for (const intent of ['bug', 'use_case']) {
    const url = decodeURIComponent(about({ intent, title: 'Login fails for anna@example.com', body: `key ${noegle} and anna@example.com, on the checkout page` }));
    assert.doesNotMatch(url, /anna@example\.com/, intent);
    assert.ok(!url.includes(noegle), intent);
    assert.match(url.replaceAll('+', ' '), /on the checkout page/, `${intent}: the rest of the text is gone`);
  }
});

test('a lone half of an emoji in the report does not make the link throw (R47)', async () => {
  const url = await feedback({ what_happened: 'a\uD83Db', tool: 'browser_click\uD83D', url: 'https://a.dk/\uD83D', kind: 'broken' });
  assert.doesNotThrow(() => new URL(url));
});
