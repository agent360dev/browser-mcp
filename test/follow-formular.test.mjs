/**
 * Stoetter-trappen, sidernes del: tilmeldingen (A2), /follow/, /follow/sent/, /follow/error/ og velkomstsiden. Planen:
 * ~/.claude/plans/browsermcp-133/STOETTER-TRAPPEN-BMCP-PLAN.md; kontrakten for modtageren: MASTERPLAN-CMCP-TAVLE-605/OVERBLIK/stoetter-trappen-0112/M09-KONTRAKT-UDKAST.md.
 *
 * Formularen er en almindelig HTML-formular uden script og uden cookie. Her laeses de AEGTE filer i docs/ (byggeoutput af scripts/generate-docs.py), og
 * docs-vagten (scripts/check-docs.py) koeres mod en kopi, hvor reglerne brydes, saa den beviseligt ser det.
 *
 * J1-ordlyden og privatlivsafsnittet (JP1) proeves ikke her, men i test/jura-ordlyd.test.mjs (godkendt af Gustav 8/12 09.48, lagt ind i 59969868).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync, mkdtempSync, mkdirSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rod = join(dirname(fileURLToPath(import.meta.url)), '..');
const laes = (p) => readFileSync(join(rod, p), 'utf8');
const gaa = (d, ud = []) => {
  for (const e of readdirSync(join(rod, d), { withFileTypes: true })) {
    if (e.isDirectory()) gaa(join(d, e.name), ud); else if (e.name.endsWith('.html')) ud.push(join(d, e.name));
  }
  return ud;
};
const SIDER = gaa('docs').sort();
const formularer = (html) => [...html.matchAll(/<form class="follow"[^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]);
const tekst = (h) => h.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const INSTALL = SIDER.filter((s) => /^docs\/docs\/install-[^/]+\/index\.html$/.test(s));
const GENEREREDE = SIDER.filter((s) => /^docs\/(docs|compare|use-cases|learn|migrate)\/[^/]+\/index\.html$/.test(s));

test('der er 42 genererede sider og 15 installationsguider, og hver har den kopi af formularen, planen siger', () => {
  assert.equal(GENEREREDE.length, 42);
  assert.equal(INSTALL.length, 15);
  let i_alt = 0;
  for (const s of SIDER) {
    const n = formularer(laes(s)).length;
    const forventet = INSTALL.includes(s) ? 2 : GENEREREDE.includes(s) ? 1 : { 'docs/index.html': 1, 'docs/follow/index.html': 2, 'docs/welcome/index.html': 1 }[s] ?? 0;
    assert.equal(n, forventet, `${s}: ${n} kopier af formularen, forventet ${forventet}`);
    i_alt += n;
  }
  assert.equal(i_alt, 42 + 15 + 1 + 2 + 1, 'det samlede antal kopier af formularen');
});

test('hver kopi: fire felter efter kontrakten, J1-krydset paakraevet og ikke sat paa forhaand, freelance valgfrit, og kilden er en af de to, vi ejer', () => {
  for (const s of SIDER) {
    for (const f of formularer(laes(s))) {
      const felter = [...f.matchAll(/<input\b[^>]*\bname="([^"]+)"[^>]*>/g)];
      assert.deepEqual(felter.map((m) => m[1]), ['email', 'releases', 'freelance', 'source'], `${s}: felterne`);
      const [email, releases, freelance, kilde] = felter.map((m) => m[0]);
      assert.match(email, /type="email"/);
      assert.match(email, /\brequired\b/, `${s}: email er paakraevet`);
      assert.match(releases, /type="checkbox"/);
      assert.match(releases, /value="1"/);
      assert.match(releases, /\brequired\b/, `${s}: J1-krydset skal vaere paakraevet`);
      assert.doesNotMatch(releases, /\bchecked\b/, `${s}: J1-krydset maa ikke vaere sat paa forhaand`);
      assert.match(freelance, /type="checkbox"/);
      assert.match(freelance, /value="1"/);
      assert.doesNotMatch(freelance, /\brequired\b/, `${s}: freelance er valgfrit`);
      assert.doesNotMatch(freelance, /\bchecked\b/, `${s}: freelance maa ikke vaere sat paa forhaand`);
      assert.match(kilde, /type="hidden"/);
      assert.match(kilde, /value="(browsermcp\.dev|browser-mcp-popup)"/, `${s}: kilden er ikke en af vores to (de to andre hoerer til computermcp.dev)`);
      assert.match(f, /^<form class="follow" method="post" action="[^"]+">/, `${s}: formularen sender ikke som POST`);
    }
  }
});

test('hver kopi: linket «Privacy» til /privacy.html#sign-up staar lige under knappen, og der staar ingen anden tekst dér', () => {
  for (const s of SIDER) {
    for (const f of formularer(laes(s))) {
      const efter = f.slice(f.lastIndexOf('</button>') + '</button>'.length).replace('</form>', '').replace(/\s+/g, ' ').trim();
      assert.equal(efter, '<a class="priv" href="/privacy.html#sign-up">Privacy</a>', `${s}: under knappen staar noget andet end linket`);
      assert.match(f, /<button type="submit">Follow along<\/button>/, `${s}: knappen hedder ikke «Follow along»`);
      assert.ok(f.indexOf('<button') < f.indexOf('class="priv"'), `${s}: linket staar ikke under knappen`);
    }
  }
});

test('alle kopier sender til samme modtager, og skabelonen har den samme: en absolut https-adresse - eller, til modtageren er valgt, kun pladsholderen [MODTAGER], som docs-vagten afviser', () => {
  const PLADS = '[MODTAGER]';
  const actions = new Set();
  for (const s of SIDER) for (const f of formularer(laes(s))) actions.add(f.match(/action="([^"]*)"/)[1]);
  assert.equal(actions.size, 1, `forskellige modtagere: ${[...actions]}`);
  const [a] = [...actions];
  assert.ok(laes('content/follow-form.html').includes(`action="${a}"`), 'skabelonen og siderne er ikke ens');
  assert.ok(laes('scripts/generate-docs.py').includes("follow-form.html"), 'generatoren bruger ikke skabelonen');
  // Hvad vagten siger om modtageren: den afviser alt andet end en https-adresse uden pladsholder (regel fra f8268f05), saa en modtager, der gaar igennem her, skal ogsaa gaa igennem dér.
  const vagt = spawnSync('python3', [join(rod, 'scripts/check-docs.py')], { encoding: 'utf8', cwd: rod });
  const afvistModtager = vagt.stdout.split('\n').filter((l) => /formularens modtager er ['"]/.test(l));
  if (a === PLADS) {
    // Mellemtilstanden: modtageren er ikke valgt. Pladsholderen er kun formularens action - ikke en tekst, et link eller et felt - og vagten holder siden fra at gaa live med den.
    for (const s of SIDER) {
      const h = laes(s);
      assert.equal(h.split(PLADS).length - 1, formularer(h).length, `${s}: ${PLADS} staar et andet sted end som formularens action`);
    }
    assert.equal(afvistModtager.length, 1, `docs-vagten afviser ikke ${PLADS}: ${vagt.stdout}`);
  } else {
    // Den endelige modtager. Vaerten er ikke valgt endnu og laases ikke fast her; kravet er, at den er en rigtig, absolut https-adresse uden pladsholder.
    assert.doesNotMatch(a, /[\[\]{}<>\s]/, `modtageren indeholder en pladsholder eller et ugyldigt tegn: ${a}`);
    let url;
    assert.doesNotThrow(() => { url = new URL(a); }, `modtageren er ikke en absolut adresse (en relativ action sender emailen til siden selv): ${a}`);
    assert.equal(url.protocol, 'https:', `modtageren er ikke https: ${a}`);
    assert.ok(url.hostname.includes('.') && url.username === '' && url.password === '', `modtagerens vaert er ikke et domaenenavn: ${a}`);
    assert.deepEqual(afvistModtager, [], `docs-vagten afviser modtageren ${a}: ${vagt.stdout}`);
  }
});

test('siderne har intet script, ingen cookie og intet kald til en tredjepart: formularen er ren HTML', () => {
  for (const s of ['docs/follow/index.html', 'docs/follow/sent/index.html', 'docs/follow/error/index.html', 'docs/welcome/index.html']) {
    const h = laes(s);
    assert.doesNotMatch(h, /<script\b/i, `${s}: har et script`);
    assert.doesNotMatch(h, /document\.cookie|set-cookie|http-equiv/i, `${s}: saetter en cookie`);
    assert.doesNotMatch(h, /\bon[a-z]+\s*=\s*["']/i, `${s}: har en haendelsesattribut`);
    assert.doesNotMatch(h, /\s(?:src|srcset)="(?:https?:)?\/\//i, `${s}: henter noget udefra`);
    assert.doesNotMatch(h, /<(?:iframe|embed|object)\b/i, `${s}: indlejrer en anden side`);
    assert.deepEqual([...h.matchAll(/<link\b[^>]*\bhref="https?:\/\/[^"]+"[^>]*>/g)].map((m) => m[0]).filter((l) => !/rel="canonical"/.test(l)), [], `${s}: link til en tredjepart ud over canonical`);
  }
  // formularerne i de genererede sider, forsiden og foden: heller ikke et script inde i selve formularen
  for (const s of SIDER) for (const f of formularer(laes(s))) assert.doesNotMatch(f, /<script|\son[a-z]+=/i, `${s}: script i formularen`);
});

test('/follow/: #from-popup viser kopien, der sender browser-mcp-popup, ellers sendes browsermcp.dev - med ren CSS, og adressen er den, popuppen aabner', () => {
  const h = laes('docs/follow/index.html');
  const popup = h.indexOf('<div id="from-popup" class="popup-copy">'), almindelig = h.indexOf('<div class="plain-copy">');
  assert.ok(popup > -1 && almindelig > popup, 'kopien til popuppen skal staa FOER den almindelige (soeskende-vaelgeren ~ ser kun fremad)');
  const [kopiP, kopiA] = [h.slice(popup, almindelig), h.slice(almindelig)];
  assert.match(kopiP, /name="source" value="browser-mcp-popup"/);
  assert.match(kopiA, /name="source" value="browsermcp\.dev"/);
  assert.equal(formularer(kopiP).length, 1);
  assert.equal(formularer(kopiA).length, 1);
  const css = laes('docs/assets/docs.css');
  for (const regel of ['.popup-copy{display:none}', '.popup-copy:target{display:block}', '.popup-copy:target~.plain-copy{display:none}']) {
    assert.ok(css.includes(regel), `docs.css mangler ${regel}`);
  }
  assert.match(laes('extension/popup.html'), /id="folgGo" href="https:\/\/browsermcp\.dev\/follow\/#from-popup"/);
  assert.match(laes('extension/popup.js'), /'https:\/\/browsermcp\.dev\/follow\/#from-popup'/);
  // siden har ingen indledning ud over overskriften
  assert.equal(tekst(h.slice(h.indexOf('<main'), popup)), 'Follow what we build');
});

test('/follow/sent/ og /follow/error/ findes med planens tekster, uden script, noindex og uden for sitemappet - det er kontraktens to svarsider', () => {
  const sent = laes('docs/follow/sent/index.html'), fejl = laes('docs/follow/error/index.html');
  const hoved = (h) => tekst(h.slice(h.indexOf('<main'), h.indexOf('</main>')));
  assert.equal(hoved(sent), 'Follow what we build Check your email and click the link in it to finish signing up.');
  assert.equal(hoved(fejl), 'Follow what we build That did not go through. Try again in a minute, or open an issue if it keeps failing.');
  for (const [h, adr] of [[sent, '/follow/sent/'], [fejl, '/follow/error/']]) {
    assert.match(h, new RegExp(`<link rel="canonical" href="https://browsermcp\\.dev${adr}">`));
    assert.match(h, /<meta name="robots" content="noindex,follow">/);
    assert.equal(formularer(h).length, 0, 'svarsiden har en formular');
    assert.doesNotMatch(laes('docs/sitemap.xml'), new RegExp(`browsermcp\\.dev${adr}`));
  }
  // «open an issue» peger paa repoets issues; «Try again» tilbage til formularen
  assert.match(fejl, /<a href="\/follow\/">Try again<\/a>/);
  assert.match(fejl, /<a href="https:\/\/github\.com\/agent360dev\/browser-mcp\/issues">open an issue<\/a>/);
});

test('forsiden har id="film" paa filmen (Computer MCP\'s spejlkort peger paa https://browsermcp.dev/#film)', () => {
  const h = laes('docs/index.html');
  assert.equal((h.match(/\bid="film"/g) || []).length, 1, 'id="film" skal findes praecis én gang');
  assert.match(h, /<figure class="film" id="film">\s*<input[^>]*>\s*<video id="filmv" src="\/film-v2\.mp4"/, 'id="film" skal sidde paa den film, der spiller');
  assert.ok(statSync(join(rod, 'docs/film-v2.mp4')).size > 10_000);
});

test('formularen staar i foden: forsiden og hver genereret side, uden for <main>; i installationsguiderne ogsaa efter de fire trin', () => {
  const forside = laes('docs/index.html');
  assert.ok(forside.indexOf('<form class="follow"') > forside.indexOf('<footer>'), 'forsidens formular staar ikke i foden');
  for (const s of GENEREREDE) {
    const h = laes(s);
    const foden = h.indexOf('<footer class="sitefoot">');
    assert.ok(foden > h.indexOf('</main>'), `${s}: foden staar ikke efter <main>`);
    assert.equal(formularer(h.slice(foden)).length, 1, `${s}: foden har ikke én formular`);
  }
  for (const s of INSTALL) {
    const h = laes(s);
    const trin = h.search(/<h2[^>]*>[^<]*four steps[^<]*<\/h2>/i);
    const boks = h.indexOf('<div class="follow-inline">');
    assert.ok(trin > -1 && boks > trin, `${s}: formularen staar ikke efter afsnittet med de fire trin`);
    assert.equal((h.match(/<div class="follow-inline">/g) || []).length, 1, `${s}: skal have præcis én formular efter trinene`);
    const naeste = h.slice(trin + 10).search(/<h2[ >]/);
    assert.ok(boks - trin - 10 <= naeste + 1, `${s}: formularen staar ikke lige foer det afsnit, der kommer efter trinene (den staar ${boks - trin} tegn efter overskriften, naeste h2 ${naeste + 10})`);
  }
});

test('velkomstsiden har det, planen siger: filmen, et eksempel, stjernen, tilmeldingen, Computer MCP og «Made by Agent360» med link til agent360.dk', () => {
  const h = laes('docs/welcome/index.html');
  assert.match(h, /<main class="welcome" id="main">/);
  assert.match(h, /<h1>Browser MCP is installed<\/h1>/);
  assert.match(h, /<video src="\/film-v2\.mp4" poster="\/film-v2\.jpg"[^>]*\bcontrols\b/);
  assert.ok(existsSync(join(rod, 'docs/film-v2.mp4')) && existsSync(join(rod, 'docs/film-v2.jpg')));
  assert.match(tekst(h), /Try saying Open my GitHub notifications and summarise them/);
  assert.match(h, /<a class="pill" href="https:\/\/github\.com\/agent360dev\/browser-mcp">Star on GitHub<\/a>/);
  assert.equal(formularer(h).length, 1);
  assert.match(formularer(h)[0], /name="source" value="browsermcp\.dev"/);
  assert.match(tekst(h), /On a Mac\? Computer MCP lets the same agent use your other apps\./);
  assert.match(h, /<a href="https:\/\/computermcp\.dev\/#recording" rel="nofollow">Computer MCP<\/a>/);
  assert.match(tekst(h), /Made by Agent360 See what else we build at agent360\.dk/);
  assert.match(h, /<a href="https:\/\/agent360\.dk" rel="nofollow">agent360\.dk<\/a>/);
  assert.match(h, /<meta name="robots" content="noindex,follow">/);
  assert.doesNotMatch(tekst(h), /60 seconds|in 60 s/, 'filmen er 19,6 sekunder, ikke 60');
});

test('CSS-blokken til formularen er ordret den samme i docs.css og i forsidens egen style', () => {
  const blok = (t) => t.match(/\/\* follow-form \*\/[\s\S]*?\/\* \/follow-form \*\//)?.[0];
  assert.ok(blok(laes('docs/assets/docs.css')), 'docs.css har ingen blok');
  assert.equal(blok(laes('docs/index.html')), blok(laes('docs/assets/docs.css')));
});

test('docs-vagten (check-docs.py) er groen paa repoet, og roed, naar en regel for tilmeldingen brydes', () => {
  const ok = spawnSync('python3', [join(rod, 'scripts/check-docs.py')], { encoding: 'utf8', cwd: rod });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  // En kopi af det, vagten laeser. Uden .git findes ingen tags; vagtens egen tag-regel fejler da i hver koersel - saa der sammenlignes paa vores regels meldinger.
  const tmp = mkdtempSync(join(tmpdir(), 'bmcp-docsgate-'));
  try {
    for (const d of ['docs', 'content', 'scripts', 'extension', 'noter']) cpSync(join(rod, d), join(tmp, d), { recursive: true });
    mkdirSync(join(tmp, 'mcp-server'));
    cpSync(join(rod, 'mcp-server/tools.js'), join(tmp, 'mcp-server/tools.js'));
    for (const f of ['README.md', 'llms-install.md', 'WISHLIST.md', 'CHANGELOG.md']) if (existsSync(join(rod, f))) cpSync(join(rod, f), join(tmp, f));
    const vagt = () => spawnSync('python3', [join(tmp, 'scripts/check-docs.py')], { encoding: 'utf8', cwd: tmp }).stdout;
    const meldinger = (u) => u.split('\n').filter((l) => /tilmeldingens|J1-krydset|freelance-krydset|formularens|under knappen|canonical|noindex|sitemap\.xml, men|sætter en cookie|har et script/.test(l));
    assert.deepEqual(meldinger(vagt()), [], 'vagten melder noget paa den uaendrede kopi');
    const goer = (sti, fn) => { const f = join(tmp, sti); const o = readFileSync(f, 'utf8'); writeFileSync(f, fn(o)); const u = meldinger(vagt()); writeFileSync(f, o); return u; };
    assert.ok(goer('docs/follow/index.html', (t) => t.replace('</body>', '<script>1</script></body>')).some((l) => /har et script/.test(l)), 'et script paa /follow/ slap igennem vagten');
    assert.ok(goer('docs/follow/sent/index.html', (t) => t.replace('</body>', '<script>document.cookie="a=1"</script></body>')).some((l) => /sætter en cookie/.test(l)), 'en cookie slap igennem vagten');
    assert.ok(goer('docs/follow/index.html', (t) => t.replace(/name="releases" value="1" required/, 'name="releases" value="1" checked required')).some((l) => /J1-krydset/.test(l)), 'et forhaandsatkrydset J1 slap igennem vagten');
    assert.ok(goer('docs/index.html', (t) => t.replace('<a class="priv" href="/privacy.html#sign-up">Privacy</a>', '<a class="priv" href="/privacy.html#sign-up">Privacy</a> We never share it.')).some((l) => /under knappen/.test(l)), 'ekstra tekst under knappen slap igennem vagten');
    assert.ok(goer('docs/welcome/index.html', (t) => t.replace('<meta name="robots" content="noindex,follow">', '')).some((l) => /noindex/.test(l)), 'en side uden noindex slap igennem vagten');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
