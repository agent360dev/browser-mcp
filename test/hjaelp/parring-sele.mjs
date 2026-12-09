/**
 * #188 (del 2a): de proever, der laeser funktioner ud af mcp-server/index.js og koerer dem i en `new Function`, skal give dem de
 * moduler, index.js har uden for funktionerne. Parringen er et af dem: gaten i liveConnections spoerger den.
 *
 * Her faar de den AEGTE parring (mcp-server/parring.js), men med en midlertidig noeglemappe. En proeve maa aldrig laese eller skrive
 * Gustavs egen ~/.browser-mcp/pairing, og et flag, hans egen parring har sat, ville ellers afvise de gamle falske udvidelser.
 */
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { lavParring, lavLager } from '../../mcp-server/parring.js';

const mapper = [];
after(() => { for (const d of mapper) if (/\/bmcp-sele-[A-Za-z0-9]+$/.test(d)) rmSync(d, { recursive: true, force: true }); });

export function parringTilProeve() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-sele-')));
  mapper.push(d);
  return lavParring({ lager: lavLager({ mappe: join(d, '.browser-mcp') }) });
}
