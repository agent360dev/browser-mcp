/**
 * #188 (del 2a): serverens noeglemappe og engangskoden (mcp-server/parring.js), uden netvaerk og uden server.
 *
 * Designets 4.1 og 4.2.2. Lageret faar sin mappe (og et fs, der kan iagttages) som parametre; ingen af delene findes som en
 * miljoevariabel eller kontakt i det, der udgives. Hver vagt er proevet roed uden sin egen kode (se commit-beskeden).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as realFs from 'node:fs';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, linkSync, readFileSync, readdirSync, statSync, rmSync, chmodSync, realpathSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lavLager, lavKodeudsteder, KODE_LEVETID_MS } from '../mcp-server/parring.js';
import * as P from '../extension/parring-protokol.js';

const PARRING_JS = fileURLToPath(new URL('../mcp-server/parring.js', import.meta.url));
const rydListe = [];
const nyHjem = () => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-lager-'))); rydListe.push(d); return join(d, '.browser-mcp'); };
// Kun de mapper, denne fil selv har lavet (navnet tjekkes, foer noget slettes).
after(() => { for (const d of rydListe) if (/\/bmcp-lager-[A-Za-z0-9]+$/.test(d)) rmSync(d, { recursive: true, force: true }); });
const INSTANS = '0123456789abcdef', ANDEN = 'fedcba9876543210';
const K = new Uint8Array(32).map((_, i) => i + 1);
const tilstand = (sti) => statSync(sti).mode & 0o777;
// Windows har ingen POSIX-filrettigheder eller uid: serveren springer ejer- og rettighedstjekket over dér (parring.js:43, SECURITY.md).
// MAALT 9/12 (PR #153): Windows melder 0666 (438) for hver fil, og process.getuid findes ikke. Prøver af netop de tjek koerer kun paa POSIX.
const POSIX = process.platform !== 'win32';
const KUN_POSIX = POSIX ? false : 'Windows har ingen POSIX-filrettigheder eller uid (parring.js:43, SECURITY.md)';

// Et fs, der noterer hvert kald og - ved FOERSTE skrivning til en fil - hvilken tilstand filen har paa det tidspunkt.
function iagttagetFs() {
  const kald = [], skrivninger = [], aabnet = new Map();
  const fs = new Proxy(realFs, {
    get(mål, navn) {
      const f = mål[navn];
      if (typeof f !== 'function') return f;
      return (...a) => {
        if (['openSync', 'linkSync', 'renameSync', 'chmodSync', 'unlinkSync'].includes(navn)) kald.push({ navn, a });
        if (navn === 'writeSync') {
          const sti = aabnet.get(a[0]);
          skrivninger.push({ sti, tilstandVedSkrivning: mål.fstatSync(a[0]).mode & 0o777,
            // Ved link() skal den midlertidige fil vaere hel: den laeses her, naar skrivningen er sket.
          });
        }
        const r = f.apply(mål, a);
        if (navn === 'openSync') aabnet.set(r, a[0]);
        return r;
      };
    },
  });
  return { fs, kald, skrivninger };
}

// ── Engangskoden ────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('koden: samme kode ved hvert kald, mens den lever; ny foerst naar den er brugt eller udloebet; kun én gang; 10 minutter', () => {
  let nu = 1_000_000;
  const u = lavKodeudsteder({ nu: () => nu });
  assert.equal(KODE_LEVETID_MS, 600000);
  assert.equal(u.aktuel(), null, 'ingen kode, foer nogen har bedt om den');
  const a = u.udsted();
  assert.match(a.kode, /^[0-9A-HJKMNP-TV-Z]{12}$/);
  for (let i = 0; i < 20; i++) { nu += 5000; assert.equal(u.udsted().kode, a.kode, 'et nyt kald giver samme kode'); }
  assert.equal(u.aktuel(), a.kode);
  nu = 1_000_000 + 599_999;
  assert.equal(u.aktuel(), a.kode, 'lever stadig 1 ms foer 10 minutter');
  nu = 1_000_000 + 600_000;
  assert.equal(u.aktuel(), null, 'udloebet efter 10 minutter');
  const b = u.udsted();
  assert.notEqual(b.kode, a.kode, 'efter udloeb en ny kode');
  assert.equal(u.brug('AAAAAAAAAAAA'), false, 'en forkert kode bruger intet');
  assert.equal(u.aktuel(), b.kode, 'en forkert kode brugte ikke den rigtige');
  assert.equal(u.brug(b.kode), true);
  assert.equal(u.brug(b.kode), false, 'kun én gang');
  assert.equal(u.aktuel(), null);
  const c = u.udsted();
  assert.notEqual(c.kode, b.kode, 'efter brug en ny kode');
});

// ── Mappen ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('mappen er 0700, ogsaa naar den fandtes med 0755, og nye mapper laves 0700', { skip: KUN_POSIX }, () => {
  const mappe = nyHjem();
  const l = lavLager({ mappe });
  assert.ok(l.serverId().id);
  assert.equal(tilstand(l.dir), 0o700);
  assert.equal(tilstand(mappe), 0o700, '~/.browser-mcp laves 0700, naar den ikke fandtes');
  // En eksisterende mappe med aabne rettigheder strammes.
  const mappe2 = nyHjem();
  mkdirSync(join(mappe2, 'pairing'), { recursive: true, mode: 0o755 });
  chmodSync(join(mappe2, 'pairing'), 0o755);
  assert.equal(tilstand(join(mappe2, 'pairing')), 0o755);
  const l2 = lavLager({ mappe: mappe2 });
  assert.equal(l2.gemParring(INSTANS, K).ok, true);
  assert.equal(tilstand(l2.dir), 0o700, 'strammet til 0700 selv om den fandtes');
});

test('mappen kan ikke vaere et link, og er den ejet af en anden, bruges den ikke', { skip: KUN_POSIX }, () => {
  const mappe = nyHjem();
  const maal = join(mappe, '..', 'andensteds');
  mkdirSync(maal, { recursive: true });
  mkdirSync(mappe, { recursive: true });
  symlinkSync(maal, join(mappe, 'pairing'));
  const r = lavLager({ mappe }).serverId();
  assert.match(r.fejl, /not a plain folder/);
  assert.deepEqual(readdirSync(maal), [], 'intet skrevet gennem linket');
  assert.equal(lavLager({ mappe }).gemParring(INSTANS, K).ok, false);
  const mappe2 = nyHjem();
  const fremmed = lavLager({ mappe: mappe2, uid: process.getuid() + 1 });
  assert.match(fremmed.serverId().fejl, /another user/);
});

// ── Noeglefilerne ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test('en noeglefil skrives som en NY fil med wx og 0600 fra foerste byte og omdoebes paa plads (aldrig chmod bagefter)', { skip: KUN_POSIX }, () => {
  process.umask(0o022);   // saa en fil uden eksplicit tilstand ville blive 0644, og proeven ikke kan snydes af en streng umask
  const mappe = nyHjem();
  const { fs, kald, skrivninger } = iagttagetFs();
  const l = lavLager({ mappe, fs });
  assert.equal(l.gemParring(INSTANS, K).ok, true);
  const aabninger = kald.filter((k) => k.navn === 'openSync');
  assert.ok(aabninger.length >= 2, 'noeglefilen og flagfilen');
  for (const a of aabninger) {
    assert.equal(a.a[1], 'wx', 'oprettes med wx: en eksisterende fil overskrives aldrig paa stedet');
    assert.equal(a.a[2], 0o600, 'tilstanden gives i selve open-kaldet');
  }
  assert.ok(skrivninger.length >= 2);
  for (const s of skrivninger) assert.equal(s.tilstandVedSkrivning, 0o600, `${s.sti}: filen var ikke 0600, da den foerste byte blev skrevet`);
  const noegleAabning = aabninger.find((a) => /\.json\.[0-9a-f]+\.tmp$/.test(a.a[0]));
  assert.ok(noegleAabning, 'noeglen skrives i en midlertidig fil i samme mappe');
  const omdoeb = kald.find((k) => k.navn === 'renameSync');
  assert.deepEqual([omdoeb.a[0], omdoeb.a[1]], [noegleAabning.a[0], join(l.dir, `${INSTANS}.json`)], 'og omdoebes paa plads');
  assert.equal(kald.filter((k) => k.navn === 'chmodSync').every((k) => k.a[0] === l.dir), true, 'den eneste chmod er paa mappen, aldrig paa en noeglefil');
  assert.equal(tilstand(join(l.dir, `${INSTANS}.json`)), 0o600);
  const indhold = JSON.parse(readFileSync(join(l.dir, `${INSTANS}.json`), 'utf8'));
  assert.equal(indhold.version, 1, 'et versionsfelt');
  assert.equal(indhold.instance, INSTANS);
  assert.deepEqual(l.noegle(INSTANS), { K, via: 'code' });
  assert.deepEqual(readdirSync(l.dir).filter((n) => n.endsWith('.tmp')), [], 'ingen midlertidige filer efterlades');
});

test('én fil pr. instans: to parringer overskriver ikke hinanden, og en ny parring af samme instans erstatter noeglen', () => {
  const mappe = nyHjem();
  const l = lavLager({ mappe });
  const K2 = new Uint8Array(32).fill(9), K3 = new Uint8Array(32).fill(7);
  assert.equal(l.gemParring(INSTANS, K).ok, true);
  assert.equal(l.gemParring(ANDEN, K2).ok, true);
  assert.deepEqual(l.noegle(INSTANS), { K, via: 'code' });
  assert.deepEqual(l.noegle(ANDEN), { K: K2, via: 'code' });
  assert.equal(l.gemParring(INSTANS, K3).ok, true);
  assert.deepEqual(l.noegle(INSTANS), { K: K3, via: 'code' });
  assert.deepEqual(l.noegle(ANDEN), { K: K2, via: 'code' });
  assert.deepEqual(l.noegle('1111111111111111'), { ingen: true });
  assert.deepEqual(l.noegle('../../etc/x'), { ingen: true }, 'kun en instans paa 16 hex naar filsystemet');
});

test('server-id: lavet i en midlertidig fil og lagt paa plads med link() (aldrig skrevet paa det rigtige navn), og derefter ens', () => {
  const mappe = nyHjem();
  const { fs, kald } = iagttagetFs();
  const l = lavLager({ mappe, fs });
  const a = l.serverId();
  assert.match(a.id, /^[0-9a-f]{32}$/);
  assert.equal(l.serverId().id, a.id, 'samme id ved hvert laes');
  const sti = join(l.dir, 'server-id');
  assert.equal(kald.filter((k) => k.navn === 'openSync' && k.a[0] === sti).length, 0, 'server-id oprettes aldrig direkte (en anden server kunne laese den tom)');
  const link = kald.find((k) => k.navn === 'linkSync');
  assert.ok(link, 'link() lægger den paa plads');
  assert.equal(link.a[1], sti);
  assert.match(link.a[0], /server-id\.[0-9a-f]+\.tmp$/);
  assert.equal(readFileSync(sti, 'utf8').trim(), a.id, 'hel fil');
  assert.equal(readdirSync(l.dir).filter((n) => n.endsWith('.tmp')).length, 0, 'den midlertidige fil er fjernet');
  if (POSIX) assert.equal(tilstand(sti), 0o600);
  // En anden server, der kom foerst (EEXIST), faar dens id.
  const mappe2 = nyHjem();
  const forst = lavLager({ mappe: mappe2 }).serverId().id;
  const sen = lavLager({ mappe: mappe2 }).serverId().id;
  assert.equal(sen, forst);
});

test('server-id: otte processer, der starter samtidig uden fil, faar ALLE samme id', async () => {
  const mappe = nyHjem();
  const naar = Date.now() + 1500;
  const kode = `
    const { lavLager } = await import(${JSON.stringify(pathToFileURL(PARRING_JS).href)});
    while (Date.now() < ${naar}) {}
    const r = lavLager({ mappe: ${JSON.stringify(mappe)} }).serverId();
    process.stdout.write(JSON.stringify(r));`;
  const ud = await Promise.all(Array.from({ length: 8 }, () => new Promise((ok, fejl) => {
    const b = spawn(process.execPath, ['--input-type=module', '-e', kode], { stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = '';
    b.stdout.on('data', (d) => { o += d; }); b.stderr.on('data', (d) => { e += d; });
    b.on('close', (c) => (c === 0 ? ok(JSON.parse(o)) : fejl(new Error(e))));
  })));
  assert.deepEqual(ud.filter((r) => r.fejl), [], 'ingen faar en fejl');
  assert.equal(new Set(ud.map((r) => r.id)).size, 1, 'samme server-id i alle otte');
  assert.match(ud[0].id, /^[0-9a-f]{32}$/);
});

test('to processer, der parrer hver sin instans samtidig, beholder begge noegler', async () => {
  const mappe = nyHjem();
  const naar = Date.now() + 1500;
  const kor = (instans, fyld) => new Promise((ok, fejl) => {
    const kode = `
      const { lavLager } = await import(${JSON.stringify(pathToFileURL(PARRING_JS).href)});
      while (Date.now() < ${naar}) {}
      const r = lavLager({ mappe: ${JSON.stringify(mappe)} }).gemParring(${JSON.stringify(instans)}, new Uint8Array(32).fill(${fyld}));
      process.stdout.write(JSON.stringify(r));`;
    const b = spawn(process.execPath, ['--input-type=module', '-e', kode], { stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = '';
    b.stdout.on('data', (d) => { o += d; }); b.stderr.on('data', (d) => { e += d; });
    b.on('close', (c) => (c === 0 ? ok(JSON.parse(o)) : fejl(new Error(e))));
  });
  const [a, b] = await Promise.all([kor(INSTANS, 11), kor(ANDEN, 22)]);
  assert.equal(a.ok && b.ok, true);
  const l = lavLager({ mappe });
  assert.deepEqual(l.noegle(INSTANS), { K: new Uint8Array(32).fill(11), via: 'code' });
  assert.deepEqual(l.noegle(ANDEN), { K: new Uint8Array(32).fill(22), via: 'code' });
});

// ── Laesning: lstat-tjek ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('en noeglefil, der ikke er til at stole paa, afvises og det siges: link, aabne bits, hardlink, mappe, fremmed ejer', { skip: KUN_POSIX }, () => {
  const mappe = nyHjem();
  const log = [];
  const l = lavLager({ mappe, log: (t) => log.push(t) });
  assert.equal(l.gemParring(INSTANS, K).ok, true);
  const sti = join(l.dir, `${INSTANS}.json`);
  const gyldig = readFileSync(sti, 'utf8');
  const proev = (forbered, forventet) => {
    rmSync(sti, { recursive: true, force: true });
    forbered();
    log.length = 0;
    const r = l.noegle(INSTANS);
    assert.match(r.afvist || '', forventet, `forventede afvisning (${forventet}), fik ${JSON.stringify(r)}`);
    assert.equal(log.length, 1, 'det siges');
    assert.match(log[0], /was not used/);
  };
  proev(() => { writeFileSync(join(l.dir, 'maal.json'), gyldig, { mode: 0o600 }); symlinkSync(join(l.dir, 'maal.json'), sti); }, /link/);
  proev(() => { writeFileSync(sti, gyldig, { mode: 0o640 }); chmodSync(sti, 0o640); }, /group or others/);
  proev(() => { writeFileSync(sti, gyldig, { mode: 0o604 }); chmodSync(sti, 0o604); }, /group or others/);
  proev(() => { writeFileSync(sti, gyldig, { mode: 0o600 }); linkSync(sti, join(mappe, '..', 'andet-navn')); }, /more than one name/);
  proev(() => { mkdirSync(sti); }, /not a regular file/);
  rmSync(sti, { recursive: true, force: true });
  writeFileSync(sti, gyldig, { mode: 0o600 });
  assert.deepEqual(l.noegle(INSTANS), { K, via: 'code' }, 'kontrol: den gyldige fil bruges');
  const fremmed = lavLager({ mappe, uid: process.getuid() + 1, log: (t) => log.push(t) });
  assert.match(fremmed.noegle(INSTANS).afvist, /owned by another user/);
});

test('indholdet tjekkes: ugyldig JSON, en anden instans, forkert noeglelaengde, ukendt og nyere version afvises (og en nyere overskrives aldrig)', () => {
  const mappe = nyHjem();
  const l = lavLager({ mappe });
  l.serverId();
  const sti = join(l.dir, `${INSTANS}.json`);
  const skriv = (t) => { rmSync(sti, { force: true }); writeFileSync(sti, t, { mode: 0o600 }); };
  skriv('ikke json'); assert.match(l.noegle(INSTANS).afvist, /JSON/);
  skriv(JSON.stringify({ version: 1, instance: ANDEN, k: P.tilB64u(K) })); assert.match(l.noegle(INSTANS).afvist, /does not match/);
  skriv(JSON.stringify({ version: 1, instance: INSTANS, k: P.tilB64u(new Uint8Array(31)) })); assert.match(l.noegle(INSTANS).afvist, /does not match/);
  skriv(JSON.stringify({ version: 0, instance: INSTANS, k: P.tilB64u(K) })); assert.match(l.noegle(INSTANS).afvist, /unknown/);
  const nyere = JSON.stringify({ version: 2, instance: INSTANS, k: P.tilB64u(K), ekstra: true });
  skriv(nyere); assert.match(l.noegle(INSTANS).afvist, /newer version/);
  const r = l.gemParring(INSTANS, new Uint8Array(32).fill(3));
  assert.equal(r.ok, false);
  assert.match(r.aarsag, /newer version/);
  assert.equal(readFileSync(sti, 'utf8'), nyere, 'en nyere fil er uroert');
});

// ── Flaget ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('flaget «maskinen har parret» saettes kun af en fuldfoert parring (N3), og en flagfil, der ikke er til at stole paa, taeller som sat', () => {
  const mappe = nyHjem();
  const l = lavLager({ mappe });
  assert.equal(l.maskinenHarParret(), false, 'ingen mappe');
  l.serverId();
  assert.equal(l.maskinenHarParret(), false, 'at faa et server-id er ikke en parring');
  assert.equal(l.noegle(INSTANS).ingen, true);
  assert.equal(l.maskinenHarParret(), false, 'at lede efter en noegle er ikke en parring');
  assert.equal(l.gemParring('bad', K).ok, false);
  assert.equal(l.gemParring(INSTANS, new Uint8Array(5)).ok, false);
  assert.equal(l.maskinenHarParret(), false, 'en parring, der ikke kunne gemmes, saetter intet');
  assert.equal(l.gemParring(INSTANS, K).ok, true);
  assert.equal(l.maskinenHarParret(), true);
  if (POSIX) assert.equal(tilstand(join(l.dir, 'machine-has-paired')), 0o600);
  // Flaget bliver, ogsaa naar noeglen fjernes (en bruger, der trykker «Remove», goer ikke maskinen uparret).
  rmSync(join(l.dir, `${INSTANS}.json`));
  assert.equal(l.maskinenHarParret(), true);
  // Uden flagfil men med en gyldig noeglefil (et nedbrud mellem de to): stadig sat.
  const m2 = nyHjem(); const l2 = lavLager({ mappe: m2 });
  l2.gemParring(INSTANS, K); rmSync(join(l2.dir, 'machine-has-paired'));
  assert.equal(l2.maskinenHarParret(), true);
  // En flagfil, der er et link, taeller som sat (den sikre retning), og det siges. (Kun POSIX: se KUN_POSIX.)
  if (POSIX) {
    const m3 = nyHjem(); const log = []; const l3 = lavLager({ mappe: m3, log: (t) => log.push(t) });
    l3.serverId();
    symlinkSync('/etc/hosts', join(l3.dir, 'machine-has-paired'));
    assert.equal(l3.maskinenHarParret(), true);
    assert.match(log.join('\n'), /not trusted/);
  }
});

test('filerne laeses ved hvert kald: en parring lavet af en anden server virker med det samme', () => {
  const mappe = nyHjem();
  const a = lavLager({ mappe }), b = lavLager({ mappe });
  assert.deepEqual(a.noegle(INSTANS), { ingen: true });
  assert.equal(b.gemParring(INSTANS, K).ok, true);
  assert.deepEqual(a.noegle(INSTANS), { K, via: 'code' });
  assert.equal(a.maskinenHarParret(), true);
});
