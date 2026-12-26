import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const docs = resolve(process.env.SVAERM_DOCS_ROOT || join(root, 'docs'));

function crawl(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? crawl(path) : [path];
  });
}

function normalized(url) {
  return url.origin + url.pathname.replace(/\/$/, '');
}

const answers = ['follow/sent/index.html', 'follow/error/index.html'];

test('llms.txt links every published HTML and Markdown page found under docs', () => {
  const pages = crawl(docs).filter(path => /\.(?:html|md)$/.test(path)
    // The missing-route error document is not a published content page.
    && relative(docs, path) !== '404.html'
    // The two answers a visitor gets after the sign-up form are not pages to look up; they are noindex (checked below).
    && !answers.includes(relative(docs, path).split(sep).join('/')));
  for (const answer of answers) {
    assert.match(readFileSync(join(docs, answer), 'utf8'), /<meta name="robots" content="noindex/, `${answer} is left out of the AI index, so it must be noindex`);
  }
  assert.ok(pages.length > 40, 'Scan the site files, not a short fixed list or the sitemap');
  const links = [...readFileSync(join(docs, 'llms.txt'), 'utf8')
    .matchAll(/\[[^\]\n]+\]\((https:\/\/browsermcp\.dev[^\s)]+)\)/g)]
    .map(match => new URL(match[1]));
  const linked = new Set(links.map(normalized));
  const missing = pages.map(path => relative(docs, path).split(sep).join('/').replace(/(^|\/)index\.html$/, '$1'))
    .map(path => new URL(path, 'https://browsermcp.dev/'))
    .filter(url => !linked.has(normalized(url)))
    .map(url => url.href).sort();
  assert.deepEqual(missing, [], 'Every page must have a Markdown link in the AI index');
});
