import './token-11-1-mirrors.mjs';
// Decision rules found in TOKEN/REVIEW-TEKSTER-2512.md and checked against the local code.
// These must survive future merges; checking size and locked safety phrases alone is insufficient.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../mcp-server/tools.js';
const tool = name => TOOLS.find(t => t.name === `browser_${name}`);
const field = (name, key) => tool(name).inputSchema.properties[key].description;

test('11.1: shortening keeps the distinctions that change which action an agent chooses', () => {
  assert.match(tool('double_click').description, /open an item where two single clicks would start an inline rename/);
  assert.match(tool('fill').description, /replaces what is there/);
  assert.match(tool('network').description, /stop ends it and discards the list/);
  assert.match(tool('network').description, /other sites' frames and from workers may be missing/);
  assert.match(tool('batch').description, /next answer on the lane tells it, so make a reading call before you resend/);
  assert.match(field('click', 'selector'), /exact text first, then partial/);
  assert.match(field('select_option', 'option'), /exact first, then partial/);
  assert.match(field('select_option', 'option'), /exact value in a native <select> wins/);
  assert.match(tool('partition').description, /if it drives none yet, new picks one and says which/);
  assert.match(tool('download').description, /length_checked: false means the size was not checked/);
  assert.match(field('dismiss_overlays', 'scope'), /aggressive closes those too: the text is lost/);
  assert.match(tool('press_key').description, /with shift only z: redo/);
  for (const name of ['screenshot', 'pdf', 'recording', 'download']) {
    assert.match(tool(name).description + field(name, 'path'), /also through links/, name);
  }
  assert.match(tool('wait').description, /visibility_checked:false: check before acting/);
});
