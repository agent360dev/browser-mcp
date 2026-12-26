#!/usr/bin/env node
/**
 * Counts what the tool definitions weigh in every turn of a client.
 *
 *   node scripts/tael-vaerktoejer.mjs <path to tools.js> [--max N] [--alle-annoteret]
 *
 * The count is the length of JSON.stringify of the whole tool list, which is the form index.js hands to the client on
 * tools/list (`tools: TOOLS`, no mapping). It prints the total and the five largest tools, and exits 1 when
 *   - the total is over --max, or
 *   - --alle-annoteret is given and a tool has no annotations object with readOnlyHint and destructiveHint as booleans.
 * Exit 2 is a usage or load error, so a broken call is never mistaken for a green one.
 *
 * It works on a loose file: tools.js has no imports, and a copy that does not end in .mjs (or sits where no package.json
 * says "type": "module") is copied to a temporary .mjs file before it is imported. Nothing else of the repo is needed.
 */
import { mkdtempSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function usage(msg) {
  if (msg) console.error(msg);
  console.error('usage: node scripts/tael-vaerktoejer.mjs <path to tools.js> [--max N] [--alle-annoteret]');
  process.exit(2);
}

const args = process.argv.slice(2);
let file = null;
let max = null;
let alleAnnoteret = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--max') {
    const v = args[++i];
    if (v === undefined || !/^\d+$/.test(v)) usage('--max needs a whole number');
    max = Number(v);
  } else if (a.startsWith('--max=')) {
    const v = a.slice('--max='.length);
    if (!/^\d+$/.test(v)) usage('--max needs a whole number');
    max = Number(v);
  } else if (a === '--alle-annoteret') {
    alleAnnoteret = true;
  } else if (a.startsWith('--')) {
    usage(`unknown option ${a}`);
  } else if (file === null) {
    file = a;
  } else {
    usage('only one file can be counted');
  }
}
if (file === null) usage('no file given');
file = resolve(file);
if (!existsSync(file)) usage(`no such file: ${file}`);

let tmp = null;
let tools;
let indlaest = false;
try {
  let target = file;
  if (!file.endsWith('.mjs')) {
    tmp = mkdtempSync(join(tmpdir(), 'tael-vaerktoejer-'));
    target = join(tmp, 'tools.mjs');
    copyFileSync(file, target);
  }
  const mod = await import(pathToFileURL(target).href);
  tools = mod.TOOLS;
  indlaest = true;
} catch (e) {
  console.error(`could not load ${file}: ${e && e.message ? e.message : e}`);
} finally {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
}
if (!indlaest) process.exit(2);   // after the cleanup above: process.exit inside catch skips finally
if (!Array.isArray(tools) || tools.length === 0) usage(`${file} does not export a TOOLS array`);

// annotations.title is the label a client shows the user, not part of the definition a model is given, so it is left out of the
// count and reported on its own line.
const counted = (t) => {
  if (!t.annotations || typeof t.annotations.title !== 'string') return t;
  const { title, ...hints } = t.annotations;
  return { ...t, annotations: hints };
};
const total = JSON.stringify(tools.map(counted)).length;
const titleChars = JSON.stringify(tools).length - total;
const perTool = tools.map((t) => ({ name: t.name, chars: JSON.stringify(counted(t)).length }));
const largest = [...perTool].sort((a, b) => b.chars - a.chars).slice(0, 5);

console.log(`${tools.length} tools, ${total} characters of definitions (about ${Math.round(total / 4)} tokens per turn)`);
console.log(`display titles, not counted above: ${titleChars} characters`);
console.log('largest:');
for (const t of largest) console.log(`  ${t.name}: ${t.chars}`);
console.log(`top 3 together: ${largest.slice(0, 3).reduce((s, t) => s + t.chars, 0)}`);

let failed = false;
if (max !== null && total > max) {
  console.error(`FAIL: ${total} characters is over --max ${max} (${total - max} too many)`);
  failed = true;
}
if (alleAnnoteret) {
  const mangler = tools.filter((t) => {
    const a = t.annotations;
    return !a || typeof a !== 'object' || Array.isArray(a)
      || typeof a.readOnlyHint !== 'boolean' || typeof a.destructiveHint !== 'boolean';
  }).map((t) => t.name);
  if (mangler.length) {
    console.error(`FAIL: ${mangler.length} of ${tools.length} tools lack annotations: ${mangler.join(', ')}`);
    failed = true;
  } else {
    console.log(`all ${tools.length} tools carry annotations`);
  }
}
process.exit(failed ? 1 : 0);
