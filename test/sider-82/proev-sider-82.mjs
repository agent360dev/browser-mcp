#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { examineCoverage } from './belaeg-82.mjs';
import { writeFileSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv[2] || join(here, '../..'));
const py = spawnSync(process.env.PYTHON || 'python3', ['-I', '-X', 'utf8', join(here, 'laes-sider-82.py'), root],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
if (py.status !== 0) {
  console.error('IKKE MAALT: laeseselen fejlede:', py.error?.message || py.stderr.trim());
  process.exit(2);
}
const { comparisons, site } = JSON.parse(py.stdout);
const failures = [];
let checks = 0;
function check(code, label, fn) {
  checks++;
  try { fn(); } catch (e) { failures.push({ code, label, reason: e.message.split('\n')[0] }); }
}
function requireThat(value, reason) { assert.ok(value, reason); }
const paths = ['browsermcp-io', 'playwright-mcp', 'browser-automation-mcp-servers',
  'browser-mcp-alternatives', 'browser-use', 'mcp-chrome'];
check('SIX', 'generatorens PAGES og docs/compare', () => {
  assert.deepEqual(comparisons.map(p => p.route).sort(), paths.map(p => `/compare/${p}`).sort());
  assert.deepEqual(Object.keys(site).filter(p => p.startsWith('compare/')).sort(),
    paths.map(p => `compare/${p}/index.html`).sort());
});

const months = 'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';
const dates = new RegExp(`\\b(?:20\\d{2}-\\d{2}-\\d{2}|\\d{1,2} (?:${months}) 20\\d{2}|(?:${months}) \\d{1,2}, 20\\d{2})\\b`, 'g');
const elapsed = /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:days?|weeks?|months?|years?)\s+ago\b/i;
const product = /browsermcp\.io|@browsermcp\/mcp|BrowserMCP\/mcp|Playwright|Chrome DevTools|chrome-devtools-mcp|browser[- ]use|Browser Harness|agent-browser|Claude in Chrome|Anthropic|mcp-chrome|Puppeteer|Vibe|@vibebrowser/i;
const sourceNamed = /GitHub API|GitHub and npm APIs|public APIs|npm (?:registry|downloads API)|PyPI|README|Anthropic.s support page|their (?:docs|documentation|changelog)|its own changelog|GitHub search API/i;
const textOf = data => data.sections.map(s => `${s.heading}\n${s.blocks.map(b => b.text).join('\n')}`).join('\n');
const wordsOnly = text => text.replace(/https?:\/\/[^\s<>]+/g, '');
const tokens = text => wordsOnly(text).match(/(?<![\p{L}\p{N}_])v?\d+(?:[,.]\d+)*(?![\p{L}\p{N}_])/gu) || [];
const bag = values => {
  const counts = new Map(); for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts].sort((a, b) => a[0].localeCompare(b[0]));
};
function firstDifference(expected, actual) {
  const a = new Map(bag(expected)), b = new Map(bag(actual));
  return [...new Set([...a.keys(), ...b.keys()])].filter(k => a.get(k) !== b.get(k))
    .map(k => `${k}: kilde=${a.get(k) || 0}, HTML=${b.get(k) || 0}`).slice(0, 5).join('; ');
}
let coverage = [];
try { coverage = examineCoverage(root, comparisons); } catch(e) {
  console.error('IKKE MAALT: belaeg/daekningsfil:',e.message); process.exit(2);
}
for(const r of coverage) {
  for(const f of r.failures) check(f.code, `${r.route} / ${r.section} / ${r.key}`,()=>requireThat(false,f.reason));
  if(!r.failures.length) check('CLAIM_OK',r.key,()=>{});
}
if(process.env.BMCP82_REPORT) writeFileSync(process.env.BMCP82_REPORT,JSON.stringify(coverage,null,2)+'\n');
for (const p of comparisons) {
  const actual = textOf(p.actual), expected = textOf(p.expected);
  check('NUM_SOURCE', p.route, () => {
    const diff = firstDifference(tokens(expected), tokens(actual));
    requireThat(!diff, diff);
  });
  check('DATE_SOURCE', p.route, () => {
    const diff = firstDifference(expected.match(dates) || [], actual.match(dates) || []);
    requireThat(!diff, diff);
  });
  check('RELATIVE_DATE', p.route, () => requireThat(!elapsed.test(actual), 'relativ aktivitetsdato'));
}

// Published numbers are compared by product and metric, not as an unordered bag.
// The all-servers table is canonical; HTML is independently tied to Markdown above.
const matrix = comparisons.find(p => p.route.endsWith('/browser-automation-mcp-servers'));
const rows = matrix.actual.sections.flatMap(s => s.blocks).filter(b => b.cells.length === 6);
const facts = rows.slice(1).map(b => ({ name: b.cells[0], stars: b.cells[1], downloads: b.cells[3], release: b.cells[4].match(/v?\d+\.\d+\.\d+/)?.[0] }));
const alias = name => name.replace(/\s*\(.*$/, '').toLowerCase();
const chromeTable = comparisons.find(p => p.route.endsWith('/mcp-chrome')).actual.sections.flatMap(s => s.blocks);
facts.push({name:'mcp-chrome',stars:chromeTable.find(b=>b.cells[0]==='GitHub stars').cells[1],
  downloads:chromeTable.find(b=>b.cells[0]==='npm downloads/week').cells[1].match(/^\d[\d,]*/)[0]});
const findFact = name => facts.find(f => {
  const n = alias(name), fName = alias(f.name);
  return n === fName || (n.includes('@browsermcp/mcp') && fName === 'browsermcp.io') ||
    (n === 'browser-use' && fName === 'browser use') ||
    (n === 'chrome-devtools-mcp' && fName === 'chrome devtools mcp') ||
    (n === 'browser mcp' && fName === 'browser mcp by agent360');
});
for (const p of comparisons) {
  for (const s of p.actual.sections) {
    const blocks = s.blocks;
    for (const b of blocks.filter(b => b.cells.length)) {
      const f = findFact(b.cells[0]);
      if (f && b.cells.length === 4) {
        check('NUM_CROSS', `${p.route}: ${f.name} downloads`, () => {
          if (/^\d/.test(f.downloads)) requireThat(b.cells[1] === f.downloads, `${b.cells[1]} != ${f.downloads}`);
          if (f.release) requireThat(b.cells[2].includes(f.release), `${b.cells[2]} != ${f.release}`);
        });
      }
      if (/^GitHub stars/.test(b.cells[0]) && b.cells.length === 3) {
        const headers = blocks.find(x => x.cells.length === 3)?.cells;
        for (let i = 1; i < 3; i++) {
          const entry = findFact(headers?.[i] || '');
          if (entry) check('NUM_CROSS', `${p.route}: ${entry.name} stars`, () =>
            requireThat(b.cells[i] === entry.stars, `${b.cells[i]} != ${entry.stars}`));
        }
      }
    }
    // Product-led prose on all six pages. Stop at the next product name so
    // a neighbour's star/download total cannot satisfy this product's check.
    const names = ['Browser Harness', 'agent-browser', 'Claude in Chrome', 'Playwright MCP',
      'Chrome DevTools MCP', 'chrome-devtools-mcp', 'Browser Use', 'browser-use', 'browsermcp.io', 'mcp-chrome'];
    for (const b of blocks.filter(b => !b.cells.length)) {
      const lower = b.text.toLowerCase(), mentions = [];
      for (const name of names) {
        let at = 0;
        while ((at = lower.indexOf(name.toLowerCase(), at)) >= 0) {
          if (!/[\w/-]/.test(b.text[at-1] || '') && !/[\w/-]/.test(b.text[at+name.length] || '')) mentions.push({at,name});
          at += name.length;
        }
      }
      mentions.sort((a,b)=>a.at-b.at);
      // Product-led list items keep their subject when they mention a parent
      // project in a quote (Harness: "engine inside Browser Use").
      if (b.tag === 'li' && mentions[0]?.at === 0) mentions.splice(1);
      for (const [i, {at, name}] of mentions.entries()) {
        const f = findFact(name);
        if (!f) continue;
          const end = mentions[i+1]?.at || b.text.length;
          const chunk = b.text.slice(at + name.length, end);
          const star = chunk.match(/(\d[\d,]*) (?:GitHub )?stars/);
          const dl = chunk.match(/(\d[\d,]*) npm downloads/);
          if (star) check('NUM_CROSS', `${p.route}: ${name} prose stars`, () => requireThat(star[1] === f.stars, `${star[1]} != ${f.stars}`));
          if (dl) check('NUM_CROSS', `${p.route}: ${name} prose downloads`, () => requireThat(dl[1] === f.downloads, `${dl[1]} != ${f.downloads}`));
      }
    }
  }
}

check('PASTE', 'forsidens kopier-blok', () => {
  const paste = site['index.html'].paste;
  requireThat(paste, 'mangler #paste-ai');
  requireThat(paste.text.includes('Paste this to your AI assistant'), 'mangler overskrift');
  requireThat(paste.links.includes('/llms-install.md'), 'forkert vejledningslink');
  requireThat(paste.code.length === 1 && paste.code[0].includes('https://browsermcp.dev/llms-install.md'), 'forkert URL i kopieret tekst');
  requireThat(paste.copyTargets.includes(paste.codeIds[0]), 'Copy peger ikke paa teksten');
  const published = readFileSync(join(root, 'docs/llms-install.md'), 'utf8');
  requireThat(published.length > 100, 'tom installationsguide');
  assert.equal(published, readFileSync(join(root, 'content/llms-install.md'), 'utf8'), 'llms-install.md afviger fra kilden');
});

const docs = join(root, 'docs');
let localLinks = 0;
for (const [file, doc] of Object.entries(site)) {
  for (const { value } of doc.links) {
    let url;
    try { url = new URL(value, `https://browsermcp.dev/${file.replace(/index\.html$/, '')}`); } catch { continue; }
    if (url.hostname !== 'browsermcp.dev' || !['http:', 'https:'].includes(url.protocol)) continue;
    localLinks++;
    check('LINK', `${file}: ${value}`, () => {
      const pathname = decodeURIComponent(url.pathname);
      const candidate = resolve(docs, `.${pathname}`);
      requireThat(!relative(docs, candidate).startsWith(`..${sep}`), 'link uden for docs');
      const options = [candidate, join(candidate, 'index.html'), `${candidate}.html`];
      const target = options.find(p => existsSync(p) && statSync(p).isFile());
      requireThat(target, 'lokalt linkmaal mangler');
      const rel = relative(docs, target).split(sep).join('/');
      if (url.hash && site[rel]) {
        const fragment = decodeURIComponent(url.hash.slice(1)).split(':~:text=')[0];
        requireThat(!fragment || site[rel].ids.includes(fragment), `anker #${fragment} mangler`);
      }
    });
  }
}
if (process.env.BMCP82_COVERAGE === '1') console.log(JSON.stringify(coverage, null, 2));
for (const f of failures) console.error(`FAIL [${f.code}] ${f.label}: ${f.reason}`);
console.log(`8.2: ${comparisons.length} sammenligningssider; ${coverage.length} paastandsblokke; ${Object.keys(site).length} HTML-sider; ${localLinks} interne links`);
console.log(`RESULTAT: ${checks - failures.length}/${checks} kontroller; ${failures.length} fejl`);
process.exitCode = failures.length ? 1 : 0;
