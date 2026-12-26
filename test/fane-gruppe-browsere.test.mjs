/**
 * 1.38: Opera's answer (test/fane-og-gruppe.test.mjs) changes nothing where groups work. In Chrome, Edge and Brave a session's tabs get
 * one group with the same name and the same colour as in 1.37. The calls to Chrome are compared one by one; this test is green on 1.37 too.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const BASE = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const PORT = 9876;

for (const [name, ua] of [['Chrome', BASE], ['Edge', `${BASE} Edg/159.0.0.0`], ['Brave', BASE]]) {
  test(`${name}: the group gets its name and colour, and every tab goes into it`, async () => {
    const tabs = new Map([[1, -1], [2, -1]]);
    const calls = [];
    let group = null;
    const u = indlaesUdvidelse({ svar: {
      'navigator.userAgent': ua,
      'tabs.get': (id) => ({ id, url: 'https://a.example/', windowId: 1, groupId: tabs.get(id) }),
      'tabs.query': () => [],
      'tabs.group': (p) => { calls.push(['group', JSON.parse(JSON.stringify(p))]); for (const id of p.tabIds) tabs.set(id, 7001); group ??= { id: 7001 }; return 7001; },
      'tabGroups.update': (id, p) => { calls.push(['update', id, JSON.parse(JSON.stringify(p))]); return Object.assign(group, p); },
      'tabGroups.get': () => ({ ...group }),
      'tabGroups.query': () => (group ? [{ ...group }] : []),
    } });
    const session = u.hent('getSession')(PORT, PORT);
    const { label, color } = session;
    assert.ok(label && color, 'a session has a name and a colour from the start');
    await u.hent('addTabToSession')(PORT, 1);
    await u.hent('addTabToSession')(PORT, 2);
    assert.deepEqual(calls.filter((c) => c[0] === 'group'), [['group', { tabIds: [1] }], ['group', { tabIds: [2], groupId: 7001 }]]);
    assert.deepEqual(calls.filter((c) => c[0] === 'update'), [['update', 7001, { title: label, color, collapsed: false }]]);
    assert.deepEqual([...tabs.values()], [7001, 7001]);
    const r = await u.hent('dispatch')(PORT, 'set_group_label', { label: 'Invoices', color: 'green' });
    assert.deepEqual(JSON.parse(JSON.stringify(r)), { ok: true, label: 'Invoices', color: 'green', applied: true }, 'the answer has no note');
    assert.equal(group.title, 'Invoices');
    assert.equal(group.color, 'green');
  });
}
