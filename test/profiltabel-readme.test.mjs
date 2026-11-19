/**
 * R2 (1.34-review F5, 19/11-2026): README's tabel «Several Chrome profiles» skal daekke HVERT tilfaelde uden
 * BROWSER_MCP_PROFILE, som koden skelner. 141a8b8's tabel havde «more than one has a name» og «one installation, or none with
 * a name» - men ikke «én navngiven + en eller flere unavngivne». Der vaelger serveren selv som i 1.33 (vaelgerIkkeSelv kraever
 * mindst TO navngivne, mcp-server/index.js), og den kan vaelge den UNAVNGIVNE (nyeste version, ved uafgjort den sidst
 * forbundne). Koden for det tilfaelde er bundet i test/profilvalg.test.mjs («kun én navngivet»: B uden navn vaelges); her
 * bindes teksten til den, i begge README'er (npm-pakken viser mcp-server/README.md).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));

function tabel(fil) {
  const s = readFileSync(join(rod, fil), 'utf8');
  const fra = s.indexOf('### Several Chrome profiles');
  assert.ok(fra >= 0, `${fil}: afsnittet «Several Chrome profiles» findes ikke`);
  const resten = s.slice(fra);
  const slut = resten.indexOf('\n### ', 5);
  return resten.slice(0, slut < 0 ? undefined : slut).split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('|---'));
}

for (const fil of ['README.md', 'mcp-server/README.md']) {
  test(`${fil}: tabellen har en raekke for én navngiven installation plus unavngivne, og den siger hvad koden goer`, () => {
    const raekker = tabel(fil);
    const r = raekker.filter((l) => /one connected installation has a name/i.test(l.split('|')[1] || '') && /none|without a name|no name/i.test(l.split('|')[1] || ''));
    assert.equal(r.length, 1, `${fil}: ingen (eller flere) raekke(r) for «én navngiven + unavngivne»:\n${raekker.join('\n')}`);
    const tekst = r[0].split('|')[2];
    // Det koden goer (activeConnection uden laas og vaelger): nyeste version, ved uafgjort den sidst forbundne.
    assert.match(tekst, /newest extension version/);
    assert.match(tekst, /connected last/);
    // Og det, der er hullet i loeftet: den kan vaelge den unavngivne.
    assert.match(tekst, /(can|may) be (one|an installation) without a name/);
    // Noten i naeste svar og laasen (valgNote + bane.laas).
    assert.match(tekst, /next answer says which/);
    assert.match(tekst, /stays with it/);
    // Vejen ud: navngiv alle (saa profile-not-chosen) eller saet BROWSER_MCP_PROFILE.
    assert.match(tekst, /profile-not-chosen/);
    assert.match(tekst, /BROWSER_MCP_PROFILE/);
  });

  test(`${fil}: raekken «none with a name» paastaar ikke laengere at daekke én navngiven`, () => {
    const raekker = tabel(fil);
    const gammel = raekker.filter((l) => /one installation, or none with a name/.test(l));
    assert.equal(gammel.length, 0, `${fil}: «one installation, or none with a name» laeses som om én navngiven + unavngivne hoerer til her`);
  });
}
