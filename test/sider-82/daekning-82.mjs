import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const registry = JSON.parse(readFileSync(new URL('./kilder-82.json', import.meta.url), 'utf8'));
const patterns = Object.entries(registry.products).map(([id, p]) => [id, new RegExp(p.pattern, 'i')]);
export const productsIn = text => patterns.filter(([, re]) => re.test(text)).map(([id]) => id);
export const blockKey = (route, section, block) => createHash('sha256')
  .update(JSON.stringify([route, section.heading, block.tag, block.text, block.links, block.cells])).digest('hex');
export const urlsIn = block => [...new Set([...block.links, ...(block.text.match(/https?:\/\/[^\s<>]+/g) || [])])]
  .filter(u => /^https?:\/\//.test(u)).map(u => u.replace(/[.,;)]+$/, ''));
export const external = u => new URL(u).hostname !== 'browsermcp.dev';
export const approved = (u, ids) => ids.some(id => registry.products[id].urls.includes(u));
export function subjects(page, section, block) {
  // Table cells and pronouns inherit a declared subject, but never its evidence.
  const direct = productsIn(block.text).filter(id => id !== 'Agent360');
  if (direct.length) return direct;
  const context = productsIn(section.heading + ' ' + section.blocks.filter(b => b.tag === 'tr').slice(0, 1).map(b => b.text).join(' '))
    .filter(id => id !== 'Agent360');
  if (context.length) return context;
  const primary = {'/compare/browsermcp-io':'browsermcp.io','/compare/playwright-mcp':'Playwright',
    '/compare/browser-use':'browser-use','/compare/mcp-chrome':'mcp-chrome'}[page.route];
  // Conservative on mixed pages: indirect prose also requires explicit coverage.
  return primary ? [primary] : productsIn(section.blocks.map(b => b.text).join(' ')).filter(id => id !== 'Agent360');
}
export function isoDate(date) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const ms = Date.parse(date + ' UTC');
  return Number.isNaN(ms) ? 'invalid' : new Date(ms).toISOString().slice(0, 10);
}
