/**
 * /faq/ er en FAQPage: synlig tekst og JSON-LD skal vaere den samme tekst, ankrene er stabile,
 * og links ud af huset til GitHub og npm er uden sporingsparametre.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const side = readFileSync(join(rod, 'docs/faq/index.html'), 'utf8');
const tekst = (h) => h
  .replace(/<[^>]+>/g, '')
  .replace(/&quot;/g, '"')
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ')
  .trim();

const ANKRE = ['claude-code', 'not-connected', '2fa', 'vs-playwright', 'browsermcp-io', 'shared-chrome', 'clients', 'background-tab', 'data', 'stop-all', 'pdf-and-network'];

test('FAQ-siden har canonical, hop-script og de stabile ankre', () => {
  assert.match(side, /<link rel="canonical" href="https:\/\/browsermcp\.dev\/faq\/">/);
  assert.match(side, /<script src="\/assets\/hop\.js\?v=/);
  for (const id of ANKRE) assert.match(side, new RegExp(`<h2 id="${id}">`), `#${id}`);
});

test('FAQPage-spoergsmaal og svar er ordret den synlige tekst', () => {
  const ld = [...side.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const faq = ld.find((o) => o['@type'] === 'FAQPage');
  assert.ok(faq, 'FAQPage mangler');
  const krop = side.split('<div class="related">')[0];
  const blokke = [...krop.matchAll(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2 |<section |<div class="related">|$)/g)];
  assert.equal(faq.mainEntity.length, blokke.length, 'forskelligt antal spoergsmaal i data og side');
  assert.deepEqual(blokke.map((m) => m[1]), ANKRE);
  faq.mainEntity.forEach((q, i) => {
    assert.equal(q.name, tekst(blokke[i][2]), `spoergsmaal ${i + 1} afviger`);
    assert.equal(q.acceptedAnswer.text.replace(/\s+/g, ' ').trim(), tekst(blokke[i][3]), `svar ${i + 1} afviger`);
  });
});

test('siden er i sitemappet, sidefoden og docs-nav, og GitHub/npm-links er uden spor', () => {
  assert.match(readFileSync(join(rod, 'docs/sitemap.xml'), 'utf8'), /<loc>https:\/\/browsermcp\.dev\/faq\/<\/loc>/);
  assert.match(readFileSync(join(rod, 'docs/index.html'), 'utf8'), /<a href="\/faq\/">FAQ<\/a>/);
  assert.match(side, /<nav class="side"[\s\S]*<a href="\/faq\/" class="active" aria-current="page">FAQ<\/a>/);
  assert.doesNotMatch(side, /utm_/);
  for (const m of side.matchAll(/href="(https:\/\/(?:github\.com\/agent360dev\/browser-mcp|www\.npmjs\.com\/package\/@agent360\/browser-mcp)[^"]*)"/g)) {
    assert.equal(new URL(m[1]).search, '', m[1]);
  }
  assert.match(side, /href="https:\/\/github\.com\/agent360dev\/browser-mcp"/);
  assert.match(side, /href="https:\/\/www\.npmjs\.com\/package\/@agent360\/browser-mcp"/);
});
