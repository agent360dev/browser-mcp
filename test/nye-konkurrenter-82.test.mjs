/**
 * Part 8.2: the comparison pages and the front page carry the three new competitors (Browser Harness, Claude in Chrome,
 * agent-browser), every claim about them is dated "measured 22 December 2026", and the front page has a block a developer can
 * copy to an AI assistant.
 *
 * Each test was red against the old tree and is green after this change. To see it fail, point BROWSER_MCP_REPO_ROOT at a saved
 * source tree (content/ and docs/); code facts (the pairing code format) are always read from the real repo.
 *
 * What the numbers rest on (re-measured 22 December 2026, GET only; first measured 14 December):
 *   Browser Harness   GitHub API browser-use/browser-harness: 19,565 stars; release v0.1.16 (2026-12-07); newest commit 2026-12-09
 *   agent-browser     GitHub API vercel-labs/agent-browser: 56,695 stars; npm 0.45.1 (2026-12-15); 2,908,712 downloads 2026-12-15..21
 *   Claude in Chrome  Chrome Web Store listing fcoeoabgfenejglbffodgkkbkcdhcgfn: version 1.0.121 (user count left out: read from embedded data, not visible text)
 * Re-measuring means changing MEASURED_NUMBERS here and the pages in the same commit.
 *
 * ChatGPT browser extension (OpenAI), added 26 December 2026: the ninth row of the all-servers page, read that day from
 * learn.chatgpt.com/docs/chrome-extension, help.openai.com and the Chrome Web Store listing. The two pages that count eight
 * options name it in one line outside their tables.
 *
 * Part 8.2b (section 7 below): the learn page /learn/control-your-real-chrome/ said "five" and "All five give an agent your
 * browser" after the comparison pages had moved to eight. It now has the same eight rows, the same date, the same numbers (it is
 * one of the SOURCES every dating, relative-word and number check below runs over), and says precisely that agent-browser starts
 * its own Chrome for Testing unless you opt in.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const rod = resolve(process.env.BROWSER_MCP_REPO_ROOT || repo);
const read = (f) => readFileSync(join(rod, f), 'utf8');

const NAMES = ['Browser Harness', 'agent-browser', 'Claude in Chrome'];
const CHATGPT = 'ChatGPT browser extension';
const CHATGPT_READ = 'read 26 December 2026';
const MEASURED = 'measured 22 December 2026';
// Two lines were rewritten from sources read on 26 December and carry no number of 22 December (8.2, round 4).
const CHECKED = '(checked 26 December 2026)';
const MEASURED_NUMBERS = {
  'Browser Harness': ['19,565'],
  'agent-browser': ['56,695', '2,908,712'],
  'Claude in Chrome': [],
};
// [content source, generated page directory under docs/compare/]
const PAGES = [
  ['browsermcp-compare-mcp-servers', 'browser-automation-mcp-servers'],
  ['browsermcp-compare-alternatives', 'browser-mcp-alternatives'],
  ['browsermcp-compare-browser-use', 'browser-use'],
  ['browsermcp-compare-browsermcp-io', 'browsermcp-io'],
  ['browsermcp-compare-mcp-chrome', 'mcp-chrome'],
  ['browsermcp-compare-playwright-mcp', 'playwright-mcp'],
];
const LEARN = 'browsermcp-learn-control-your-real-chrome';
// every content source the dating, relative-word and number checks run over: the six comparison pages and the learn page
const SOURCES = [...PAGES.map(([n]) => n), LEARN];
const source = (name) => read(`content/${name}.md`);
const page = (dir) => read(`docs/compare/${dir}/index.html`);
const visible = (h) => h.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');

// ---- 1. the three names are on every comparison page ------------------------------------------------------------------

test('all six comparison pages name Browser Harness, Claude in Chrome and agent-browser, in the source and in the generated page', () => {
  const missing = [];
  for (const [name, dir] of PAGES) {
    const src = source(name);
    const html = visible(page(dir));
    for (const n of NAMES) {
      if (!src.includes(n)) missing.push(`content/${name}.md: ${n}`);
      if (!html.includes(n)) missing.push(`docs/compare/${dir}/: ${n}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('the all-servers table has one row per new tool, and the page says nine, not five or eight', () => {
  const src = source('browsermcp-compare-mcp-servers');
  const rows = src.split('\n').filter((l) => l.startsWith('|'));
  for (const n of [...NAMES, CHATGPT]) assert.equal(rows.filter((l) => l.split('|')[1].includes(n)).length, 1, `${n}: one table row`);
  assert.equal(rows.length, 2 + 9, 'a header, the |---| line and nine rows');
  assert.match(src, /^## The nine projects at a glance$/m);
  assert.doesNotMatch(src, /The (?:five|eight) projects at a glance|All five (?:rows|are open source)|All rows (?:were fetched|of the table)/);
  const html = page('browser-automation-mcp-servers');
  assert.match(html, /<meta name="description" content="[^"]*nine browser automation tools/);
  assert.match(html, /<h2 id="the-nine-projects-at-a-glance">/);
});

test('the alternatives page says eight options in its title and description, not "the five that exist"', () => {
  const html = page('browser-mcp-alternatives');
  assert.match(html, /<title>[^<]*eight options[^<]*<\/title>/i);
  assert.doesNotMatch(html, /<title>[^<]*five[^<]*<\/title>/i);
  assert.match(html, /<meta name="description" content="[^"]*Eight real options/);
});

test('llms.txt describes the all-servers page as nine tools and names the three and the ChatGPT extension', () => {
  const line = read('docs/llms.txt').split('\n').find((l) => l.includes('/compare/browser-automation-mcp-servers/'));
  assert.ok(line, 'the all-servers line is missing from llms.txt');
  assert.match(line, /nine-way/);
  for (const n of [...NAMES, CHATGPT]) assert.ok(line.includes(n), `llms.txt: ${n}`);
});

// ---- 2. every claim about them is dated --------------------------------------------------------------------------------

// A line that names one of the three needs its own "measured 22 December 2026" (or CHECKED), unless the
// section it sits in has an earlier running line that says it. Headings and source comments carry no claim.
test('every line about the three new tools carries "measured 22 December 2026", itself or through its section', () => {
  const undated = [];
  for (const name of SOURCES) {
    let sectionDated = false;
    source(name).split('\n').forEach((line, i) => {
      if (/^#{1,4}\s/.test(line)) { sectionDated = false; return; }
      if (line.startsWith('//')) return;
      // the table footnotes say "All rows were fetched on <date>" (or "The first eight rows"): the same date in other words
      const own = line.includes(MEASURED) || /(?:All|The first eight) rows were fetched on 22 December 2026/.test(line);
      if (NAMES.some((n) => line.includes(n)) && !own && !line.includes(CHECKED) && !sectionDated) undated.push(`content/${name}.md:${i + 1}: ${line.slice(0, 80)}`);
      if (own && !line.startsWith('|')) sectionDated = true;
    });
  }
  assert.deepEqual(undated, []);
});

test('each generated comparison page carries the date "measured 22 December 2026"', () => {
  for (const [, dir] of PAGES) assert.ok(visible(page(dir)).includes(MEASURED), `docs/compare/${dir}/`);
});

test('no relative time word in the lines about the three new tools (only their own quoted "now the engine inside Browser Use")', () => {
  const relative = /\b(?:now|currently|recently|lately|nowadays|today|yesterday|soon|this week|last week|this month)\b/i;
  const hits = [];
  for (const name of SOURCES) {
    source(name).split('\n').forEach((line, i) => {
      if (line.startsWith('//') || !NAMES.some((n) => line.includes(n))) return;
      const scan = line.replace(/(?:is )?now the engine inside Browser Use/g, '');
      const m = scan.match(relative);
      if (m) hits.push(`content/${name}.md:${i + 1}: ${m[0]}`);
    });
  }
  assert.deepEqual(hits, []);
});

// ---- 3. the numbers are the measured ones -----------------------------------------------------------------------------

// A segment is the text from one tool name to the end of its sentence or the next tool name. Every number written with a
// thousands comma in it must be one that was measured for that tool.
const segments = (line) => {
  const found = NAMES.flatMap((n) => [...line.matchAll(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))].map((m) => ({ n, at: m.index })));
  found.sort((a, b) => a.at - b.at);
  return found.map((f, k) => {
    const next = found[k + 1] ? found[k + 1].at : line.length;
    const text = line.slice(f.at, next);
    const stop = text.search(/(?<=[a-z0-9)`"*])\.\s/);
    return { n: f.n, text: stop > 0 ? text.slice(0, stop) : text };
  });
};

test('every number with a thousands comma next to a new tool is the one measured for it', () => {
  const wrong = [];
  for (const name of SOURCES) {
    source(name).split('\n').forEach((line, i) => {
      if (line.startsWith('//')) return;
      for (const s of segments(line)) {
        for (const num of s.text.match(/\b\d{1,3}(?:,\d{3})+\b/g) || []) {
          if (!MEASURED_NUMBERS[s.n].includes(num)) wrong.push(`content/${name}.md:${i + 1}: ${s.n} next to ${num}`);
        }
      }
    });
  }
  assert.deepEqual(wrong, []);
});

test('the all-servers page states every measured number', () => {
  const src = source('browsermcp-compare-mcp-servers');
  for (const nums of Object.values(MEASURED_NUMBERS)) for (const num of nums) assert.ok(src.includes(num), `${num} missing`);
});

// ---- 4. claims that rest on a quote ----------------------------------------------------------------------------------

test('the Claude in Chrome claims are quotes from Anthropic, not paraphrase', () => {
  const src = source('browsermcp-compare-mcp-servers');
  for (const quote of [
    'is available on paid plans (Pro, Max, Ultra, Team, and Enterprise), in the Chrome side panel, Claude Cowork, and Claude Code',
    'pauses and asks you to handle it manually',
    'shares your browser’s login state',
  ]) assert.ok(src.includes(quote), `quote missing: ${quote}`);
});

test('the Browser Harness and agent-browser claims are quotes from their published READMEs', () => {
  const src = source('browsermcp-compare-mcp-servers');
  for (const quote of [
    'Whole browser: on Chrome 144+, tick remote debugging in chrome://inspect, then click Allow',
    'Browser Harness is now the engine inside Browser Use',
    'Chrome for Testing is the default browser. You can also attach to a running Chrome with `--cdp` or `--auto-connect`',
    'Chrome 144+ shows a remote-debugging permission prompt on the first connection',
  ]) assert.ok(src.includes(quote), `quote missing: ${quote}`);
});

test('the ChatGPT extension claims are quotes from OpenAI, dated, and say that Codex chats in its desktop app can use it too', () => {
  const src = source('browsermcp-compare-mcp-servers');
  for (const quote of [
    'in Google Chrome, Microsoft Edge, Brave, Opera, or Vivaldi from the ChatGPT desktop app',
    "can read or act on sites where you're already signed in",
    'a new ChatGPT or Codex chat with access to your computer',
    'By default, ChatGPT asks before it interacts with each new website',
    'can depend on rollout and your workspace settings',
  ]) assert.ok(src.includes(quote), `quote missing: ${quote}`);
  const wrong = [];
  for (const name of ['browsermcp-compare-mcp-servers', 'browsermcp-compare-alternatives', LEARN]) {
    const lines = source(name).split('\n').filter((l) => !/^(?:\/\/|#|\*\*[^*]*\?\*\*$)/.test(l) && /ChatGPT/.test(l));
    assert.ok(lines.length, `content/${name}.md does not name the ChatGPT extension`);
    for (const l of lines) {
      if (!l.includes(CHATGPT_READ) && !l.includes('the ChatGPT row on 26 December 2026') && !/no commit date|which are both Chrome Web Store/.test(l)) wrong.push(`${name}: undated: ${l.slice(0, 90)}`);
      // OpenAI's page starts tasks from "a new ChatGPT or Codex chat": only the Codex CLI is not mentioned there.
      if (/Use Browser MCP if[^.\n]*\bCodex\b(?! CLI| chat)/.test(l)) wrong.push(`${name}: Codex users sent away from OpenAI's extension: ${l.slice(0, 90)}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('the Playwright tab-group and background claims point at the published package, not only at main', () => {
  const src = source('browsermcp-compare-playwright-mcp');
  assert.match(src, /@playwright\/mcp` 0\.0\.88 README on npm/);
  assert.match(src, /version 0\.7\.0/);
  // Not in the 0.0.88 README (measured 22 December 2026), so the page must not claim it any more.
  assert.doesNotMatch(src, /needs extension 0\.5\.0/);
  for (const option of ['--session-name', '--session-color', '--background', '--profile-dir-name']) assert.ok(src.includes(option), option);
});

test('browsermcp.io 2.x stands with its dates: 2.0.0 on 26 Oct 2026, latest 2.5.0 on 12 Nov 2026, measured 22 December 2026', () => {
  const src = source('browsermcp-compare-browsermcp-io');
  assert.match(src, /`2\.0\.0`, published 26 Oct 2026/);
  assert.match(src, /`2\.5\.0`, published 12 Nov 2026[^\n]*measured 22 December 2026/);
});

// ---- 5. the front page block ---------------------------------------------------------------------------------------------

const front = () => read('docs/index.html');
const PASTE = /<div class="paste kun-pc" id="paste-ai">\s*<h3>Paste this to your AI assistant<\/h3>([\s\S]*?)<\/div>\s*<\/div>/;

test('front page: a "Paste this to your AI assistant" block in the Install section, with the llms-install.md address in the text to copy', () => {
  const html = front();
  assert.equal((html.match(/Paste this to your AI assistant/g) || []).length, 1);
  const block = html.match(PASTE);
  assert.ok(block, 'the block is missing or has another shape');
  const install = html.slice(html.indexOf('<section class="sec" id="install">'), html.indexOf('<section class="sec" id="compare"'));
  assert.ok(install.includes('Paste this to your AI assistant'), 'the block must sit in the Install section');
  const code = block[1].match(/<code id="(c\d+)">([^<]+)<\/code><button type="button" class="copy" data-for="\1" hidden>Copy<\/button>/);
  assert.ok(code, 'the block needs a code element and a Copy button that points at it (the page script wires every .copy)');
  assert.ok(code[2].includes('https://browsermcp.dev/llms-install.md'), 'the text to copy must carry the guide address');
  assert.ok(code[2].length < 300, 'a short text, not a manual');
  assert.equal((html.match(new RegExp(`id="${code[1]}"`, 'g')) || []).length, 1, 'the id must be unique');
});

test('front page: the address in the copied text is a file the site publishes, equal to its source', () => {
  assert.ok(existsSync(join(rod, 'docs/llms-install.md')));
  assert.equal(read('docs/llms-install.md'), read('content/llms-install.md'));
  assert.match(front().match(PASTE)[1], /href="\/llms-install\.md"/);
});

test('front page: the block makes no promise the guide does not hold (one human step, pairing by hand only as the fallback)', () => {
  const text = visible(front().match(PASTE)[1]);
  assert.match(text, /the step only you can do, adding the Chrome extension, and to ask you for help with pairing only if the two cannot pair by themselves/);
  const guide = read('content/llms-install.md');
  assert.match(guide, /\*\*One step always needs a human\*\* - loading the Chrome\s+extension/);
  assert.match(guide, /Only if the two halves cannot pair by themselves does the user also paste a\s+one-time\s+code/);
  assert.equal((guide.match(/HUMAN action required/g) || []).length, 1, 'the guide marks one step, and only one, as always needing a human');
  assert.doesNotMatch(text, /[–—]/, 'no long dashes on the front page');
});

// ---- 6. the migration page: can the two one-time codes be confused? -------------------------------------------------------

// browsermcp.io 2.5.0 (npm latest, published 2026-11-12), dist/chunk-G6EJQG4X.js pairingCode(): six digits, shown as "482 913"
// (three, a space, three). Their popup shows "Code: 482 913" next to an Allow button; there is nothing to paste. Our code is
// pasted into our extension and never looks like that, so the migration page needs no sentence about it. If this test goes red,
// our format moved towards theirs: write the difference in one sentence on /migrate/from-browsermcp-io/.
test('our one-time code cannot be mistaken for browsermcp.io\'s six-digit code, so the migration page needs no sentence about it', async () => {
  // SVAERM_PARRING_PROTOKOL lets the red-before run point at a changed copy of the protocol file.
  const P = await import(pathToFileURL(process.env.SVAERM_PARRING_PROTOKOL || join(repo, 'extension/parring-protokol.js')).href);
  const theirs = /^\d{3} \d{3}$/;
  assert.equal(P.KODE_TEGN, 12);
  for (let i = 0; i < 200; i++) {
    const code = P.lavParringskode();
    assert.equal(code.length, 12);
    assert.doesNotMatch(P.formaterKode(code), theirs);
    assert.match(P.formaterKode(code), /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  }
  assert.equal(P.normaliserKode('482 913'), null, 'their six digits are not a code our extension accepts');
  assert.equal(P.normaliserKode('482913'), null);
});

// ---- 7. part 8.2b: the learn page "Control your logged-in Chrome with AI" -------------------------------------------------

const learnHtml = () => read('docs/learn/control-your-real-chrome/index.html');
// the text between a "## heading" and the next "## heading" of the source
const section = (src, heading) => {
  const start = src.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `section missing: ${heading}`);
  const next = src.indexOf('\n## ', start + 1);
  return src.slice(start, next < 0 ? undefined : next);
};

test('learn page: the source and the generated page name Browser Harness, agent-browser and Claude in Chrome', () => {
  const src = source(LEARN);
  const html = visible(learnHtml());
  const missing = [];
  for (const n of NAMES) {
    if (!src.includes(n)) missing.push(`content/${LEARN}.md: ${n}`);
    if (!html.includes(n)) missing.push(`docs/learn/control-your-real-chrome/: ${n}`);
  }
  assert.deepEqual(missing, []);
});

// "the first five rows" (the rows fetched on 13 December) is fine; "five options", "the five" and "all five" are the old count
const OLD_COUNT = /\bfive (?:real )?(?:options|ways)\b|\bthe five\b|\ball five\b/i;

test('learn page: the number of options is eight in the heading, the short answer and every description, and the old count of five is gone', () => {
  const src = source(LEARN);
  const body = src.split('\n').filter((l) => !l.startsWith('//')).join('\n');
  assert.match(body, /^## The eight, measured$/m);
  assert.match(body, /\*\*Short answer:\*\* there are eight options/);
  assert.match(body, /Suggested meta description: "Eight ways to give an AI agent your actual Chrome/);
  assert.doesNotMatch(body, OLD_COUNT, 'the source still counts five options');
  const html = learnHtml();
  assert.match(html, /<h2 id="the-eight-measured">/);
  assert.match(html, /<meta name="description" content="Eight ways to give an AI agent your actual Chrome/);
  assert.match(html, /<meta property="og:description" content="Eight ways/);
  assert.match(html, /<meta name="twitter:description" content="Eight ways/);
  assert.match(html, /"@type": "TechArticle"[^\n]*"description": "Eight ways/);
  assert.doesNotMatch(html, OLD_COUNT, 'the generated page (visible text, meta tags or JSON-LD) still counts five options');
});

test('learn page: the table has eight rows, with one row for each of the three, dated and worded as the measured claims are', () => {
  const rows = section(source(LEARN), 'The eight, measured').split('\n').filter((l) => l.startsWith('|'));
  const body = rows.slice(2); // header and the |---| line
  assert.equal(body.length, 8, 'eight rows');
  const cells = (l) => l.split('|').slice(1, -1).map((c) => c.trim());
  const row = (n) => {
    const r = body.filter((l) => cells(l)[0].includes(n));
    assert.equal(r.length, 1, `${n}: one table row`);
    return cells(r[0]);
  };
  const harness = row('Browser Harness');
  assert.equal(harness[1], 'n/a (Python/PyPI)');
  assert.match(harness[2], /chrome:\/\/inspect/);
  assert.match(harness[2], /no extension/i);
  assert.equal(harness[3], '2026-12-09 (measured 22 December 2026)');
  const agent = row('agent-browser');
  assert.equal(agent[1], '2,908,712');
  // "Optional", not "Yes": its default is its own Chrome for Testing; your Chrome only through --auto-connect or --cdp
  assert.match(agent[2], /^Optional/);
  for (const w of ['Chrome for Testing', '--auto-connect', '--cdp']) assert.ok(agent[2].includes(w), `agent-browser cell: ${w}`);
  assert.equal(agent[3], '2026-12-22 (measured 22 December 2026)');
  const claude = row('Claude in Chrome');
  assert.match(claude[1], /^n\/a/);
  assert.match(claude[1], /Chrome Web Store/);
  assert.match(claude[2], /paid Anthropic plans/);
  for (const w of ['Chrome side panel', 'Claude Cowork', 'Claude Code']) assert.ok(claude[2].includes(w), `Claude in Chrome cell: ${w}`);
  assert.equal(claude[3], 'n/a');
  // the generated page has the same eight rows
  const html = learnHtml();
  const tableHtml = html.slice(html.indexOf('<h2 id="the-eight-measured">'), html.indexOf('<h2 id="how-to-choose-in-one-pass">'));
  assert.equal((tableHtml.match(/<tr><td/g) || []).length, 8);
});

test('learn page: "How to choose" has a line for the three, and says Cursor and Codex are not on Anthropic\'s list', () => {
  const choose = section(source(LEARN), 'How to choose, in one pass');
  for (const n of NAMES) assert.ok(choose.includes(n), `How to choose: ${n}`);
  assert.match(choose, /agent-browser[^\n]*`--auto-connect` or `--cdp`/);
  assert.match(choose, /Cursor and Codex are not on/);
});

test('learn page: it no longer says all of them give an agent your browser; the three that start with their own browser say so', () => {
  const closing = section(source(LEARN), 'The question worth asking before any of them');
  assert.doesNotMatch(closing, /\ball (?:five|eight)\b[^.\n]*\bgive an agent your browser/i);
  // the sentence names who starts with a browser of their own and that you opt in to yours
  assert.match(closing, /Playwright MCP, Chrome DevTools MCP and agent-browser start with a browser of their own/);
  assert.match(closing, /opt in/);
  assert.ok(closing.includes(MEASURED), 'the agent-browser wording carries its date');
});

test('learn page: the FAQ covers the extension-less pair and the extension-based ones, not "the three extension-based ones"', () => {
  const faq = section(source(LEARN), 'Frequently asked questions');
  assert.doesNotMatch(faq, /any of the three extension-based ones/);
  assert.match(faq, /Browser Harness's README says to tick remote debugging in `chrome:\/\/inspect`/);
  assert.match(faq, /agent-browser's documentation says Chrome 144\+ shows a remote-debugging permission prompt/);
  assert.match(faq, /Claude in Chrome has Anthropic/);
  assert.match(faq, /GitHub organization `vercel-labs`/);
});

test('no page states the Claude in Chrome user count (read out of hidden listing data, left out on purpose)', () => {
  for (const name of SOURCES) assert.doesNotMatch(source(name), /28,000,000|28 million|28M users/i, `content/${name}.md`);
  assert.doesNotMatch(visible(learnHtml()), /28,000,000|28 million/i);
});
