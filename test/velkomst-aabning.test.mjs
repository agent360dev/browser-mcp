/**
 * Stoetter-trappen, velkomstsiden: den aabnes EN gang ved installation (chrome.runtime.onInstalled, reason «install»), aldrig ellers.
 * Planen: STOETTER-TRAPPEN-BMCP-PLAN.md, afsnittet «Fuldskaermssiden». Proeverne koerer den AEGTE background.js i selen.
 * (Popuppens «See what's new» peger siden 1.36 paa udgivelsessiden paa GitHub, ikke paa velkomstsiden; se smaa-rettelser-136-r5.test.mjs.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROD, indlaesUdvidelse, OFFSCREEN_AFSENDER } from './hjaelp/udvidelses-sele.mjs';

const VELKOMST = 'https://browsermcp.dev/welcome/';
const laes = (p) => readFileSync(join(ROD, p), 'utf8');
const vent = (ms = 20) => new Promise((ok) => setTimeout(ok, ms));
const velkomstFaner = (u) => u.optager.til('tabs.create').filter((k) => String(k.args[0]?.url || '').includes('/welcome'));

test('en NY installation aabner velkomstsiden praecis een gang, og broen bygges stadig', { timeout: 20000 }, async () => {
  const u = indlaesUdvidelse();
  await u.fyr('runtime.onInstalled', { reason: 'install' });
  await vent();
  assert.equal(u.optager.antal('tabs.create'), 1, `fane-oprettelser: ${JSON.stringify(u.optager.til('tabs.create').map((k) => k.args))}`);
  assert.deepEqual(JSON.parse(JSON.stringify(u.optager.til('tabs.create')[0].args[0])), { url: VELKOMST });
  assert.ok(u.optager.antal('offscreen.createDocument') >= 1, 'en ny installation skal stadig bygge sin bro');
  assert.equal(u.optager.antal('offscreen.closeDocument'), 0, 'en ny installation lukker ikke den bro, den selv bygger');
});

test('opdatering, genindlaesning, Chrome-opdatering, ukendt aarsag og start aabner IKKE velkomstsiden', { timeout: 30000 }, async () => {
  for (const reason of ['update', 'chrome_update', 'shared_module_update', undefined, '', 'INSTALL', 'install ']) {
    const u = indlaesUdvidelse();
    await u.fyr('runtime.onInstalled', reason === undefined ? {} : { reason });
    await vent();
    assert.equal(u.optager.antal('tabs.create'), 0, `reason ${JSON.stringify(reason)} aabnede en fane`);
  }
  const u = indlaesUdvidelse();
  await u.fyr('runtime.onStartup');
  await vent();
  assert.equal(u.optager.antal('tabs.create'), 0, 'en start af Chrome aabnede en fane');
});

test('mens agenten arbejder aabnes velkomstsiden aldrig: 60 kommandoer giver ingen velkomstfane', { timeout: 20000 }, async () => {
  const u = indlaesUdvidelse({ svar: { 'tabs.get': (id) => ({ id, url: `https://x.dk/${id}`, active: true }) } });
  const send = (method, params = {}) => new Promise((r) => u.fyr('runtime.onMessage', { type: 'mcp_command', port: 19874, pid: 4242, gen: 'g1', method, params }, OFFSCREEN_AFSENDER, r));
  for (let i = 0; i < 60; i++) await send('list_tabs');
  assert.equal(u.optager.antal('tabs.create'), 0, 'en kommando aabnede en fane');
  assert.equal(velkomstFaner(u).length, 0, 'en kommando aabnede velkomstsiden');
});

test('en fane, der ikke kan aabnes, vaelter ikke installationen: broen er bygget, og haendelsen bliver ikke afvist', { timeout: 20000 }, async () => {
  const u = indlaesUdvidelse({ svar: { 'tabs.create': new Error('Tabs cannot be edited right now') } });
  await assert.doesNotReject(u.fyr('runtime.onInstalled', { reason: 'install' }));
  assert.ok(u.optager.antal('offscreen.createDocument') >= 1);
  assert.equal(u.optager.antal('tabs.create'), 1, 'der blev proevet praecis én gang, ikke i en lokke');
});

test('velkomstsiden staar kun ét sted i udvidelsen: installationsgrenen; popup.js aabner den ikke, og popuppens «See what\'s new» peger paa udgivelsessiden', () => {
  const bg = laes('extension/background.js');
  assert.equal((bg.match(/browsermcp\.dev\/welcome/g) || []).length, 1, 'adressen staar ikke paa praecis ét sted i background.js');
  assert.equal((bg.match(/VELKOMST_SIDE/g) || []).length, 2, 'konstanten bruges et andet sted end installationsgrenen');
  const grene = bg.slice(bg.indexOf('chrome.runtime.onInstalled.addListener'), bg.indexOf('\n});', bg.indexOf('chrome.runtime.onInstalled.addListener')));
  const inst = grene.indexOf("reason === 'install'");
  assert.ok(inst > -1 && grene.indexOf('VELKOMST_SIDE') > inst && grene.indexOf('VELKOMST_SIDE') < grene.indexOf('return;', inst), 'faneoprettelsen staar uden for installationsgrenen');
  assert.doesNotMatch(laes('extension/popup.js'), /welcome/, 'popup.js aabner selv velkomstsiden');
  assert.match(laes('extension/popup.html'), /<a href="https:\/\/github\.com\/agent360dev\/browser-mcp\/releases"[^>]*>See what's new<\/a>/);
  assert.equal((laes('extension/popup.html').match(/browsermcp\.dev\/welcome/g) || []).length, 0);
});
