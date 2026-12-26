/**
 * 1.37 (round 3, R4): «Godkend login» on every surface. browser_ask_user is NOT the way to give the agent a password or a one-time code: the page can
 * see what is typed in it, and the answer goes back to the agent. browser_fill_secret is: the person types the value in the extension's popup and the
 * agent never gets it (mcp-server/tools.js says so in browser_ask_user's own description). Round 2 changed some rows; the review found 15 files that
 * still said the old thing (opensource rule: one change = every surface).
 *
 * The rule, per sentence: a sentence that names browser_ask_user and also a password or a code (2FA, one-time, authenticator, a code) must
 * name browser_fill_secret as well, or say that the tool is NOT used for it. Questions that are not secret (a CAPTCHA, a choice, a name) stay with
 * browser_ask_user. The surfaces are the ones `grep -rln browser_ask_user README.md mcp-server/README.md content docs llms*.md` finds.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROD } from './hjaelp/udvidelses-sele.mjs';

function filer(mappe, ud = []) {
  for (const n of readdirSync(mappe)) {
    const sti = join(mappe, n);
    if (statSync(sti).isDirectory()) { if (n !== 'assets' && n !== 'node_modules') filer(sti, ud); } else if (/\.(md|html|txt)$/.test(n)) ud.push(sti);
  }
  return ud;
}
const FLADER = [join(ROD, 'README.md'), join(ROD, 'mcp-server/README.md'),
  ...readdirSync(ROD).filter((n) => /^llms.*\.md$/.test(n)).map((n) => join(ROD, n)),
  ...filer(join(ROD, 'content')), ...filer(join(ROD, 'docs'))];

const KODE = /2fa|\botp\b|one-time|authenticator|passcode|password|\bcodes?\b/i;
const NEJ = /\b(?:does not|do not|never|not for|is told not|are told not|instead of|rather than)\b/i;
// A sentence ends at . ! ? followed by a space, or at a line break. Table cells are NOT split (a row is one claim about one tool).
function saetninger(tekst) {
  const ren = tekst.replace(/<script[\s\S]*?<\/script>/gi, (m) => m.replace(/<[^>]+>/g, ' ')).replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;|&#\d+;/gi, ' ');
  return ren.split(/(?<=[.!?])\s+|\n/).map((s) => s.trim()).filter(Boolean);
}

test('R4 there is something to scan: the surfaces that name browser_ask_user', () => {
  const med = FLADER.filter((f) => readFileSync(f, 'utf8').includes('browser_ask_user'));
  assert.ok(med.length >= 20, `only ${med.length} surfaces name browser_ask_user`);
});

test('R4 no sentence on any surface sends a password or a one-time code through browser_ask_user', () => {
  const brud = [];
  for (const f of FLADER) {
    for (const s of saetninger(readFileSync(f, 'utf8'))) {
      if (!s.includes('browser_ask_user') || !KODE.test(s)) continue;
      if (s.includes('browser_fill_secret') || NEJ.test(s)) continue;
      brud.push(`${relative(ROD, f)}: ${s.slice(0, 200)}`);
    }
  }
  assert.deepEqual(brud, [], `these sentences still send a password or a code through browser_ask_user:\n${brud.join('\n')}`);
});

// Round 4 (F2): two shapes the sentence rule above cannot see.
//  (1) A DRAWING of the browser_ask_user dialog (its title «Agent360 - Action Required», the class mini-ask) or a description of «the dialog» next to a
//      code, in a card that sends the reader to a page about a code: the front page drew the ask_user dialog «Enter the code from your authenticator
//      app» under the heading «Asks you for a code only you have». No sentence there names browser_ask_user.
//  (2) A paragraph that says a code comes FROM THE PERSON («a code from you», «a code only you have») and names browser_ask_user in the next sentence
//      (the Gmail page), so that no single sentence holds both.
const DIALOG = /\bmini-ask\b|Action Required|\bdialog\b/i;
const KORT = /<article\b[\s\S]*?<\/article>/gi;
const FRA_PERSON = /\b(?:codes?|passwords?|2fa)\b[^.\n]{0,25}\b(?:from|only)\s+(?:you|the person|the user)\b/i;
function afsnit(tekst) {   // a paragraph: what stands between block ends, with the tags taken out (an md paragraph is one line)
  return tekst.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<\/(?:p|li|td|th|tr|h\d|div|article|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;|&#\d+;/gi, ' ').split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

test('R4 no card or illustration shows the browser_ask_user dialog (or «the dialog») next to a code or a password', () => {
  const brud = [];
  let kort = 0;
  for (const f of FLADER) {
    for (const [a] of readFileSync(f, 'utf8').matchAll(KORT)) {
      kort++;
      const tekst = a.replace(/<script[\s\S]*?<\/script>/gi, ' ');   // attributes stay: an aria-label describes the drawing
      if (DIALOG.test(tekst) && KODE.test(tekst)) brud.push(`${relative(ROD, f)}: ${tekst.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)}`);
    }
  }
  assert.ok(kort >= 6, `only ${kort} cards to scan`);
  assert.deepEqual(brud, [], `these cards draw the ask_user dialog for a code or a password:\n${brud.join('\n')}`);
});

test('R4 the front page\'s code card shows the popup card with KEY on its icon, and says that the agent never sees the code', () => {
  const forside = readFileSync(join(ROD, 'docs/index.html'), 'utf8');
  const [kort] = [...forside.matchAll(KORT)].map((m) => m[0]).filter((a) => a.includes('Asks you for a code only you have'));
  assert.ok(kort, 'the card «Asks you for a code only you have» is gone');
  assert.match(kort, /class="mini-key"/, 'the drawing is not the popup card');
  assert.match(kort, /class="mk-icon">KEY</, 'the icon has no KEY on it');
  assert.match(kort, /You type the code in the extension's popup; the agent never sees it/);
  assert.match(kort, /aria-label="[^"]*popup[^"]*KEY[^"]*agent never sees it"/, 'the picture\'s description does not say the same');
  assert.match(kort, /href="\/use-cases\/codex-2fa\/"/, 'the card no longer links to the page about the code');
});

test('R4 no paragraph says that a code comes from the person and names browser_ask_user without naming browser_fill_secret', () => {
  const brud = [];
  for (const f of FLADER) {
    for (const a of afsnit(readFileSync(f, 'utf8'))) {
      if (a.includes('browser_ask_user') && FRA_PERSON.test(a) && !a.includes('browser_fill_secret')) brud.push(`${relative(ROD, f)}: ${a.slice(0, 220)}`);
    }
  }
  assert.deepEqual(brud, [], `these paragraphs hand a code from the person to browser_ask_user:\n${brud.join('\n')}`);
});

test('R4 the rule is not trivially met: browser_fill_secret is named where a code is given, and the tool text says the same', () => {
  const tools = readFileSync(join(ROD, 'mcp-server/tools.js'), 'utf8');
  assert.match(tools, /For a password or a one-time code use browser_fill_secret instead/);
  for (const f of ['README.md', 'mcp-server/README.md', 'content/browsermcp-docs-capability-matrix.md', 'content/browsermcp-docs-tools.md']) {
    assert.ok(readFileSync(join(ROD, f), 'utf8').includes('browser_fill_secret'), `${f} does not name browser_fill_secret`);
  }
});
