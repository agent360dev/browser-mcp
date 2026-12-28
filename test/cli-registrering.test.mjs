import './hjaelp/ens-extension.mjs';
/**
 * `npx @agent360/browser-mcp install` skal registrere serveren hos de klienter brugeren faktisk har.
 *
 * Plan 8.2 (Fable, 11/9): installationen registrerede kun hos Claude Code; Codex, Cursor og VS Code var manuelle skridt,
 * selvom de er tre af de fire klienter guiderne naevner. Samtidig er foerste lektie fra juli stadig gaeldende: at skrive en
 * konfigurationsfil en klient ikke laeser, er en installation der siger succes og intet goer. Derfor:
 *   · Codex og VS Code registreres med deres EGNE kommandoer (codex mcp add, code --add-mcp).
 *   · Cursor har ingen kommando; dens globale fil ~/.cursor/mcp.json flettes, og eksisterende servere bevares.
 *   · En klient der ikke findes, roeres ikke, og der skrives ikke "registreret" om den.
 *
 * Testen koerer den rigtige bin/cli.js med et midlertidigt hjem og falske klient-kommandoer paa PATH, saa maskinens
 * rigtige Claude Code, Codex og VS Code aldrig roeres.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, symlinkSync, statSync, lstatSync, readdirSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(rod, 'mcp-server/bin/cli.js');

// #124: Claude Desktops mappe i et givet hjem, som cli.js finder den med proevens miljoe (Windows: APPDATA under hjemmet;
// Linux: ingen XDG_CONFIG_HOME i det minimale miljoe, altsaa ~/.config).
const desktopMappe = (hjem) => process.platform === 'darwin' ? join(hjem, 'Library', 'Application Support', 'Claude')
  : process.platform === 'win32' ? join(hjem, 'AppData', 'Roaming', 'Claude') : join(hjem, '.config', 'Claude');

// forbered(hjem) koerer foer installeren og undersoeg(hjem) efter, foer hjemmet slettes (ChatGPT-desktopappen og Codex' mappe);
// env laegges oven i det minimale miljoe (CODEX_HOME).
// fejler: attrapper, der svarer med exit 1 (en klient, der findes, men hvis registrering fejler).
function installer({ klienter = [], fejler = [], codeKanAddMcp = true, cursor = false, cursorIndhold, desktop = false, desktopIndhold, forbered, undersoeg, env = {} } = {}) {
  const hjem = mkdtempSync(join(tmpdir(), 'cli-hjem-'));
  const bin = mkdtempSync(join(tmpdir(), 'cli-bin-'));
  const log = join(hjem, 'kald.log');
  // MAALT 19/9: attrapperne var #!/bin/sh-scripts uden endelse, og PATH blev samlet med
  // ':'. Ingen af delene virker paa Windows, saa `codex` og `code` blev aldrig fundet,
  // og de to proever var roede der - laenge nok til at blokere hver eneste PR i repoet.
  // cli.js koerer rigtigt paa Windows for rigtige brugere, saa proeven skal ogsaa goere
  // det; en platform-skip ville skjule den ene platform hvor stien er svaerest.
  const win = process.platform === 'win32';
  for (const k of klienter) {
    const kanAdd = k === 'code' && codeKanAddMcp;
    if (win) {
      const hjaelp = kanAdd
        ? 'echo   --add-mcp ^<json^>  Adds a Model Context Protocol server definition'
        : 'echo.';
      writeFileSync(join(bin, k + '.cmd'),
        // MAALT 29/9 paa GitHub: cli.js citerer argumenterne gennem cmd.exe, saa %1 er "--help" MED citationstegn og
        // sammenligningen ramte aldrig - attrappen loggede «code --help», og --add-mcp blev aldrig fundet. %~1 fjerner dem.
        `@echo off\r\nif "%~1"=="--help" ( ${hjaelp} & exit /b 0 )\r\n` +
        `>>"${log}" echo ${k} %*\r\nexit /b ${fejler.includes(k) ? 1 : 0}\r\n`);
    } else {
      const hjaelp = kanAdd ? 'echo "  --add-mcp <json>  Adds a Model Context Protocol server definition"' : 'true';
      writeFileSync(join(bin, k), `#!/bin/sh\nif [ "$1" = "--help" ]; then ${hjaelp}; exit 0; fi\nprintf '%s\\n' "${k} $*" >> "${log}"\n`
        + (fejler.includes(k) ? 'echo "Error: failed" >&2\nexit 1\n' : 'exit 0\n'));
      chmodSync(join(bin, k), 0o755);
    }
  }
  if (!win) symlinkSync(process.execPath, join(bin, 'node'));
  if (cursor) {
    mkdirSync(join(hjem, '.cursor'));
    if (cursorIndhold !== undefined) writeFileSync(join(hjem, '.cursor', 'mcp.json'), cursorIndhold);
  }
  if (desktop) {
    mkdirSync(desktopMappe(hjem), { recursive: true });
    if (desktopIndhold !== undefined) writeFileSync(join(desktopMappe(hjem), 'claude_desktop_config.json'), desktopIndhold);
  }
  const foer = forbered ? forbered(hjem) : undefined;
  const ekstra = typeof env === 'function' ? env(hjem) : env;
  const r = spawnSync(process.execPath, [cli, 'install', '--skip-extension'], {
    encoding: 'utf8', timeout: 30000,
    shell: process.platform === 'win32',
    env: process.platform === 'win32'
      // R162 (Astra): ogsaa paa Windows et minimalt miljoe - brugerens Path og nodes mappe (hvor globale klienter kan ligge)
      // er ude; kun attrap-mappen og Windows' egne mapper, som cmd.exe skal bruge.
      ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, TEMP: process.env.TEMP, TMP: process.env.TMP,
          Path: `${bin};${process.env.SystemRoot}\\System32;${process.env.SystemRoot}`, HOME: hjem, USERPROFILE: hjem,
          APPDATA: join(hjem, 'AppData', 'Roaming'), LOCALAPPDATA: join(hjem, 'AppData', 'Local'), ...ekstra }
      // 20/10: PATH bar hele nodes mappe, og dér ligger globalt installerede klienter (codex kom i nvm's mappe 20/10 17.29) -
      // installeren fandt saa den RIGTIGE codex og «registrerede» i en proeve, hvor ingen klienter maa findes. Kun node selv
      // laegges ind, som et link i attrap-mappen.
      // 10.13: /usr/bin and /bin can also contain real clients. The stubs use /bin/sh
      // directly, and node already has its own link; no system PATH entry is needed.
      : { PATH: bin, HOME: hjem, USERPROFILE: hjem, ...ekstra },
  });
  const fund = undersoeg ? undersoeg(hjem, foer) : undefined;
  // MAALT 19/9: paa Windows koeres klienterne gennem cmd.exe med citerede argumenter
  // (ellers kan .cmd-attrapper slet ikke findes), saa loggen faar 'codex "mcp" "add" ...'.
  // Citaterne er et artefakt af skallen, ikke af det cli.js beder om. Normaliser dem vaek,
  // saa proeven maaler KALDET og ikke hvilken skal der laa imellem.
  const raa = existsSync(log) ? readFileSync(log, 'utf8') : '';
  // Kun paa Windows, og kun paa HELE tokens. Et foerste forsoeg brugte et globalt regex
  // og afciterede ogsaa JSON'ens indre noegler, saa argumentet ikke laengere var JSON -
  // ogsaa paa mac, hvor der intet var at rette. Skallens citering sidder yderst omkring
  // hvert argument; den pilles af dér og kun dér.
  const afciter = (t) => (t.length > 1 && t.startsWith('"') && t.endsWith('"')
    ? t.slice(1, -1).replace(/\\(["\\])/g, '$1') : t);
  const kald = process.platform === 'win32'
    ? raa.replace(/\r/g, '').split('\n').map((l) => l.split(' ').map(afciter).join(' ')).join('\n')
    : raa;
  const cursorFil = join(hjem, '.cursor', 'mcp.json');
  const cursorEfter = existsSync(cursorFil) ? readFileSync(cursorFil, 'utf8') : null;
  const desktopFil = join(desktopMappe(hjem), 'claude_desktop_config.json');
  const desktopEfter = existsSync(desktopFil) ? readFileSync(desktopFil, 'utf8') : null;
  // ingen Claude Desktop-mappe maa opstaa, hvor der ingen var (klienten er ikke installeret)
  const desktopMappeFindes = existsSync(desktopMappe(hjem));
  rmSync(bin, { recursive: true, force: true });
  rmSync(hjem, { recursive: true, force: true });
  return { status: r.status, ud: r.stdout + r.stderr, kald, cursorEfter, desktopEfter, desktopMappeFindes, fund };
}

test('install registrerer hos Codex med codex mcp add, naar codex findes', () => {
  const { status, ud, kald } = installer({ klienter: ['codex'] });
  assert.equal(status, 0, ud);
  assert.match(kald, /^codex mcp add browser-mcp -- npx @agent360\/browser-mcp@latest$/m, `codex blev ikke kaldt rigtigt: ${kald}`);
  assert.match(ud, /Codex/);
});

test('install registrerer hos VS Code med code --add-mcp, naar code kan det', () => {
  const { kald } = installer({ klienter: ['code'] });
  const linje = kald.split('\n').find((l) => l.startsWith('code --add-mcp '));
  assert.ok(linje, `code --add-mcp blev ikke kaldt: ${kald}`);
  const def = JSON.parse(linje.slice('code --add-mcp '.length));
  assert.deepEqual(def, { name: 'browser-mcp', command: 'npx', args: ['@agent360/browser-mcp@latest'] });
});

test('en VS Code uden --add-mcp faar ikke et flag den ikke kender', () => {
  const { kald } = installer({ klienter: ['code'], codeKanAddMcp: false });
  assert.doesNotMatch(kald, /--add-mcp/);
});

test('install fletter serveren ind i Cursors globale fil og bevarer de servere der stod der', () => {
  const { cursorEfter, ud } = installer({ cursor: true, cursorIndhold: JSON.stringify({ mcpServers: { anden: { command: 'x' } } }) });
  assert.ok(cursorEfter, 'Cursor-filen blev ikke skrevet');
  const d = JSON.parse(cursorEfter);
  assert.deepEqual(d.mcpServers.anden, { command: 'x' }, 'en eksisterende server blev fjernet');
  assert.deepEqual(d.mcpServers['browser-mcp'], { command: 'npx', args: ['@agent360/browser-mcp@latest'] });
  assert.match(ud, /Cursor/);
});

test('findes Cursor-mappen men ingen fil, oprettes filen', () => {
  const { cursorEfter } = installer({ cursor: true });
  assert.deepEqual(JSON.parse(cursorEfter || '{}').mcpServers?.['browser-mcp'], { command: 'npx', args: ['@agent360/browser-mcp@latest'] });
});

test('en Cursor-fil der ikke kan laeses, overskrives ikke', () => {
  const { cursorEfter } = installer({ cursor: true, cursorIndhold: '{ ikke gyldig json' });
  assert.equal(cursorEfter, '{ ikke gyldig json', 'brugerens Cursor-konfiguration blev overskrevet');
});

// #124: Claude Desktop har ingen kommando; dens claude_desktop_config.json flettes som Cursors fil.
const SERVEREN = { command: 'npx', args: ['@agent360/browser-mcp@latest'] };
// Claude Desktop paa en Mac faar en opsaetning, der giver serveren en mappe (cli-desktop-mac.test.mjs).
const PAA_DESKTOP = process.platform === 'darwin'
  ? { command: '/bin/sh', args: ['-c', 'mkdir -p "$HOME/browser-mcp-files" && cd "$HOME/browser-mcp-files" && exec npx @agent360/browser-mcp@latest'] }
  : SERVEREN;
// On Windows the Claude Desktop entry also carries env.APPDATA (the installer's environment sets it; test/cli-desktop-appdata.test.mjs
// holds that key). These tests compare the rest of the entry.
const udenAppdata = (post) => {
  if (process.platform !== 'win32') return post;
  const { env, ...rest } = post;
  assert.equal(typeof env?.APPDATA, 'string', 'on Windows the Claude Desktop entry should carry env.APPDATA');
  return rest;
};

test('#124: install fletter serveren ind i Claude Desktops fil og bevarer appens egne indstillinger og de andre servere', () => {
  const foer = { preferences: { sidebarMode: 'chat', menuBarEnabled: false }, mcpServers: { anden: { command: 'x', args: ['y'] } } };
  const { status, ud, desktopEfter } = installer({ desktop: true, desktopIndhold: JSON.stringify(foer) });
  assert.equal(status, 0, ud);
  assert.ok(desktopEfter, 'Claude Desktop-filen blev ikke skrevet');
  const d = JSON.parse(desktopEfter);
  assert.deepEqual(d.preferences, foer.preferences, 'appens egne indstillinger blev aendret');
  assert.deepEqual(d.mcpServers.anden, foer.mcpServers.anden, 'en eksisterende server blev fjernet');
  assert.deepEqual(udenAppdata(d.mcpServers['browser-mcp']), PAA_DESKTOP);
  assert.match(ud, /^✅ Registered with Claude Desktop \(.*claude_desktop_config\.json\)$/m);
});

test('#124: er browser-mcp allerede i Claude Desktops fil, roeres filen ikke, og det siges', () => {
  const foer = JSON.stringify({ mcpServers: { 'browser-mcp': { command: 'node', args: ['/min/egen/sti.js'] } } });
  const { ud, desktopEfter } = installer({ desktop: true, desktopIndhold: foer });
  assert.equal(desktopEfter, foer, 'brugerens egen browser-mcp-post blev skrevet om');
  assert.match(ud, /Already registered with Claude Desktop - nothing to do/);
});

test('#124: findes Claude Desktops mappe men ingen fil, oprettes en gyldig fil med kun denne server', () => {
  const { desktopEfter } = installer({ desktop: true });
  const fil = JSON.parse(desktopEfter || '{}');
  assert.deepEqual(Object.keys(fil), ['mcpServers']);
  assert.deepEqual(Object.keys(fil.mcpServers), ['browser-mcp']);
  assert.deepEqual(udenAppdata(fil.mcpServers['browser-mcp']), PAA_DESKTOP);
});

test('#124: en Claude Desktop-fil der ikke kan laeses, overskrives ikke, og der siges ikke «Registered»', () => {
  for (const indhold of ['{ ikke gyldig json', '[1, 2]', '{"mcpServers": []}']) {
    const { ud, desktopEfter } = installer({ desktop: true, desktopIndhold: indhold });
    assert.equal(desktopEfter, indhold, `brugerens Claude Desktop-konfiguration blev overskrevet: ${indhold}`);
    assert.match(ud, /Claude Desktop found, but .* could not be read, so it was left untouched/);
    assert.doesNotMatch(ud, /Registered with Claude Desktop/);
  }
});

// ChatGPT-desktopappen laeser Codex' config.toml (~/.codex eller $CODEX_HOME). Uden `codex` paa PATH skriver installeren selv den
// tabel, `codex mcp add` ville have skrevet - kun naar mappen findes, kun ved at tilfoeje, og aldrig i en fil den ikke kan laese.
const CODEX_TABEL = '[mcp_servers.browser-mcp]\ncommand = "npx"\nargs = ["@agent360/browser-mcp@latest"]\ntool_timeout_sec = 180\nstartup_timeout_sec = 60\n';
const WIN = process.platform === 'win32';
const ROD = !WIN && process.getuid && process.getuid() === 0;   // root skriver ogsaa i en skrivebeskyttet mappe

// Review 5/12: vagterne om skrivningen (fsync, oprydning, genlaesning, link) kan ikke ses udefra. En lille --import-fil lagt
// i hjemmet logger installerens fs-kald paa den midlertidige fil og kan spille de fejl, der ellers kun sker i virkeligheden:
//   log         kun log (og umask 022, saa en mode, umask ville aendre, kan maales)
//   skrivefejl  skrivningen af den midlertidige fil fejler halvvejs (fuld disk)
//   aendr       en anden skriver i config.toml, lige efter den midlertidige fil er skrevet
//   kapl        appen opretter config.toml, i samme oejeblik som installeren laegger sin nye fil
// cli.js importerer navngivne funktioner fra 'fs'; syncBuiltinESMExports() faar dem til at pege paa de udskiftede.
const PROEVE_KILDE = `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join } from 'node:path';
const log = process.env.PROEVE_LOG;
const hvad = process.env.PROEVE;
const o = { ...fs };
const skriv = (l) => o.appendFileSync(log, l + '\\n');
const tmp = (p) => typeof p === 'string' && /\\.config\\.toml\\.browser-mcp-\\d+\\.tmp$/.test(p);
const fds = new Map();
process.umask(0o022);
fs.openSync = (p, ...r) => { const fd = o.openSync(p, ...r); if (tmp(p)) { fds.set(fd, p); skriv('open tmp'); } return fd; };
fs.writeSync = (fd, buf, off, len, ...r) => {
  if (!fds.has(fd)) return o.writeSync(fd, buf, off, len, ...r);
  if (hvad === 'skrivefejl') {
    o.writeSync(fd, buf, off, Math.min(len, 5));
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  }
  skriv('write tmp');
  return o.writeSync(fd, buf, off, len, ...r);
};
fs.fsyncSync = (fd) => {
  if (fds.has(fd)) {
    skriv('fsync tmp');
    if (hvad === 'aendr') o.appendFileSync(join(dirname(fds.get(fd)), 'config.toml'), '# appen skrev imens\\n');
  }
  return o.fsyncSync(fd);
};
fs.closeSync = (fd) => { fds.delete(fd); return o.closeSync(fd); };
fs.renameSync = (a, b) => { if (tmp(a)) skriv('rename tmp ' + basename(b)); return o.renameSync(a, b); };
fs.linkSync = (a, b) => {
  if (tmp(a)) {
    skriv('link tmp ' + basename(b));
    if (hvad === 'kapl') o.writeFileSync(b, '# appens egen fil\\n');
  }
  return o.linkSync(a, b);
};
syncBuiltinESMExports();
`;

// mappe: Codex-mappen findes · indhold: config.toml (streng eller bytes) · mode: filens mode foer · link: config.toml er et link
// til en anden fil · haardtLink: config.toml har et haardt link mere · app: ~/Applications/ChatGPT.app findes · codexHome:
// CODEX_HOME peger paa <hjem>/andet-codex, og ~/.codex findes ogsaa (tom), saa en installer der ignorerer variablen, skriver det
// forkerte sted · mappeMode: Codex-mappens mode · proeve: se PROEVE_KILDE · resten gaar videre til installer().
function chatgpt({ mappe = true, indhold, mode, link = false, haardtLink = false, app = false, klienter = [], codexHome = false,
  mappeMode, proeve, ...resten } = {}) {
  const codexMappe = (hjem) => codexHome ? join(hjem, 'andet-codex') : join(hjem, '.codex');
  return installer({
    ...resten,
    klienter,
    env: (hjem) => ({
      ...(codexHome ? { CODEX_HOME: codexMappe(hjem) } : {}),
      ...(proeve ? { NODE_OPTIONS: `--import=${pathToFileURL(join(hjem, 'proeve.mjs')).href}`, PROEVE: proeve,
        PROEVE_LOG: join(hjem, 'proeve.log') } : {}),
    }),
    forbered: (hjem) => {
      if (proeve) writeFileSync(join(hjem, 'proeve.mjs'), PROEVE_KILDE);
      if (app) mkdirSync(join(hjem, 'Applications', 'ChatGPT.app'), { recursive: true });
      if (codexHome) mkdirSync(join(hjem, '.codex'));
      if (!mappe) return null;
      const m = codexMappe(hjem);
      mkdirSync(m);
      let ino = null;
      if (indhold !== undefined) {
        const fil = join(m, 'config.toml');
        writeFileSync(link ? join(m, 'aegte.toml') : fil, indhold);
        if (link) symlinkSync(join(m, 'aegte.toml'), fil);
        if (haardtLink) linkSync(fil, join(m, 'dotfiles-kopi.toml'));
        if (mode !== undefined) chmodSync(fil, mode);
        ino = statSync(fil).ino;
      }
      if (mappeMode !== undefined) chmodSync(m, mappeMode);
      return ino;
    },
    undersoeg: (hjem, inoFoer) => {
      const m = codexMappe(hjem);
      const fil = join(m, 'config.toml');
      const findes = existsSync(fil);
      const fund = {
        mappeFindes: existsSync(m),
        standardMappeFindes: existsSync(join(hjem, '.codex')),
        standardFilFindes: existsSync(join(hjem, '.codex', 'config.toml')),
        efter: findes ? readFileSync(fil) : null,
        mode: findes ? statSync(fil).mode & 0o777 : null,
        nyInode: findes && inoFoer != null ? statSync(fil).ino !== inoFoer : null,
        erLink: findes ? lstatSync(fil).isSymbolicLink() : null,
        tmpFiler: existsSync(m) ? readdirSync(m).filter((f) => /\.tmp$/.test(f)) : [],
        proeveLog: existsSync(join(hjem, 'proeve.log')) ? readFileSync(join(hjem, 'proeve.log'), 'utf8').trim().split('\n') : [],
      };
      // saa hjemmet kan slettes igen
      if (mappeMode !== undefined) chmodSync(m, 0o700);
      if (findes && !fund.erLink) chmodSync(fil, 0o644);
      return fund;
    },
  });
}
const registreret = /✅ (Registered with (the ChatGPT desktop app and )?Codex \(|browser-mcp is already in )/;
const selvLinjer = /^ {5}\[mcp_servers\.browser-mcp\]$/m;   // linjerne til at goere det selv

test('#chatgpt: findes Codex-mappen uden config.toml, oprettes filen med netop den tabel, codex mcp add skriver', () => {
  const { status, ud, fund } = chatgpt({});
  assert.equal(status, 0, ud);
  assert.equal(String(fund.efter), CODEX_TABEL);
  if (!WIN) assert.equal(fund.mode, 0o600, 'en ny config.toml skal kun kunne laeses af brugeren');
  assert.match(ud, /^✅ Registered with the ChatGPT desktop app and Codex \(.*config\.toml\)$/m);
  assert.deepEqual(fund.tmpFiler, [], 'en midlertidig fil blev liggende');
});

test('#chatgpt: i en fil med andre servere bevares hver byte, tabellen kommer til sidst, og filen udskiftes atomisk med sin mode', () => {
  const foer = '# mine indstillinger\nmodel = "o3"\n\n[mcp_servers.context7]\ncommand = "npx"\nargs = ["-y", "@upstash/context7-mcp"]\n\n'
    + '[mcp_servers.context7.env]\nTOKEN = "hemmelig"\n';
  const { ud, fund } = chatgpt({ indhold: foer, mode: 0o640 });
  assert.equal(String(fund.efter), foer + '\n' + CODEX_TABEL);
  if (!WIN) {
    assert.equal(fund.mode, 0o640, 'filens mode blev aendret');
    assert.equal(fund.nyInode, true, 'filen blev skrevet om paa stedet i stedet for at blive udskiftet med en faerdig kopi');
  }
  assert.deepEqual(fund.tmpFiler, [], 'en midlertidig fil blev liggende');
  assert.match(ud, /✅ Registered with the ChatGPT desktop app and Codex/);
});

test('#chatgpt: staar browser-mcp der allerede, i enhver form, roeres filen ikke, og det siges', () => {
  for (const foer of [
    '[mcp_servers.browser-mcp]\ncommand = "node"\nargs = ["/min/egen/sti.js"]\n',
    '[mcp_servers."browser-mcp"]\ncommand = "node"\n',
    "[ mcp_servers . 'browser-mcp' ]\ncommand = \"node\"\n",
    '[mcp_servers]\nbrowser-mcp.command = "node"\n',
    '[mcp_servers]\n"browser-mcp" = { command = "node" }\n',
    'mcp_servers.browser-mcp.command = "node"\n',
    '[mcp_servers.browser-mcp.env]\nA = "1"\n',
    '[mcp_servers."browser\\u002dmcp"]\ncommand = "node"\n',   // escapes i en "…"-noegle afkodes: det er browser-mcp
  ]) {
    const { ud, fund } = chatgpt({ indhold: foer });
    assert.equal(String(fund.efter), foer, `brugerens egen browser-mcp-post blev skrevet om: ${foer}`);
    assert.match(ud, /✅ browser-mcp is already in .*config\.toml - left as it is/, foer);
    assert.doesNotMatch(ud, /Registered with/, foer);
  }
});

test('#chatgpt: en overskrift i en streng eller en kommentar er ingen registrering', () => {
  const foer = '# [mcp_servers.browser-mcp] fjernet\n[mcp_servers.other]\ncommand = "node"\nargs = [\n  "--x", # [mcp_servers.browser-mcp]\n'
    + '  "[mcp_servers.browser-mcp]",\n]\nnote = """\n[mcp_servers.browser-mcp]\n"""\nlit = \'\'\'\n[mcp_servers.browser-mcp]\'\'\'\n';
  const { ud, fund } = chatgpt({ indhold: foer });
  assert.equal(String(fund.efter), foer + '\n' + CODEX_TABEL, ud);
});

// Review 5/12, nr. 3: escapes i strenge. Den farlige retning er et falsk «already»: i den flerlinjede streng staar \" foer """,
// og en laeser, der ikke springer escapet over, slutter strengen dér og tager den naeste linje for en rigtig overskrift.
test('#chatgpt: et escapet anfoerselstegn slutter ikke strengen', () => {
  for (const foer of [
    'note = """a\\"""\n[mcp_servers.browser-mcp]\nb = """ # x\nc = 1 # """\n',
    '[mcp_servers.other]\ncommand = "x"\nargs = ["a\\"]", "b"]\n',
  ]) {
    const { ud, fund } = chatgpt({ indhold: foer });
    assert.equal(String(fund.efter), foer + '\n' + CODEX_TABEL, `${JSON.stringify(foer)}\n${ud}`);
  }
});

// Review 5/12, nr. 2: Codex gemmer betroede projekter med stien som noegle. En '…'-noegle har ingen escapes, saa \ er bare et tegn.
test('#chatgpt: en projektnoegle med Windows-sti er gyldig, og tabellen tilfoejes', () => {
  for (const foer of [
    "[projects.'C:\\Users\\u\\proj']\ntrust_level = \"trusted\"\n",
    '[projects."C:\\\\Users\\\\u\\\\proj"]\ntrust_level = "trusted"\n',
  ]) {
    const { ud, fund } = chatgpt({ indhold: foer });
    assert.equal(String(fund.efter), foer + '\n' + CODEX_TABEL, `${foer}\n${ud}`);
  }
});

test('#chatgpt: gyldige tal, datoer og [[lister]] med under-tabeller tilfoejes der til', () => {
  const foer = 'n = 1_000\nf = -3.5e2\nh = 0xFF\nd = 1979-05-27 07:32:00Z\nk = 07:32:00\nb = true\ni = -inf\n'
    + '[[p]]\n[p.q]\nx = 1\n[[p]]\n[p.q]\nx = 2\n';
  const { ud, fund } = chatgpt({ indhold: foer });
  assert.equal(String(fund.efter), foer + '\n' + CODEX_TABEL, ud);
});

test('#chatgpt: en fil der ikke kan laeses sikkert, roeres ikke, og linjerne skrives ud', () => {
  for (const indhold of [
    'model = "gpt\n',                                    // streng uden slutning
    'note = """abc\n',                                   // flerlinjet streng uden slutning
    'mcp_servers = { other = { command = "x" } }\n',     // lukket inline-tabel: en ny [mcp_servers.x] ville vaere ugyldig
    '[[mcp_servers]]\nname = "x"\n',
    '[mcp_servers.browser-mcp\n',
    '[mcp_servers."b\\qx"]\n',                           // et escape, TOML ikke kender
    'det her er ikke toml\n',
    'args = [1, 2\n',
    'a = 1\rb = 2\n',
    'model = o3\n',                                      // et noegent ord er ingen vaerdi
    'x = foo bar\n',
    'a = "x\u0001y"\n',                                  // kontroltegn
    '[a]\nx = 1\n[a]\ny = 2\n',                          // samme tabel to gange
    Buffer.from([0x61, 0x20, 0x3d, 0x20, 0x22, 0xff, 0xfe, 0x22, 0x0a]),   // ikke UTF-8
  ]) {
    const { ud, fund } = chatgpt({ indhold });
    assert.ok(fund.efter && fund.efter.equals(Buffer.from(indhold)), `filen blev aendret: ${JSON.stringify(String(indhold))}`);
    assert.match(ud, /left untouched/, String(indhold));
    assert.match(ud, selvLinjer, 'linjerne til at goere det selv blev ikke skrevet ud');
    assert.doesNotMatch(ud, registreret, String(indhold));
    assert.deepEqual(fund.tmpFiler, []);
  }
});

test('#chatgpt: en config.toml der er et link, roeres ikke', { skip: WIN }, () => {
  const { ud, fund } = chatgpt({ indhold: 'model = "o3"\n', link: true });
  assert.equal(fund.erLink, true, 'linket blev erstattet af en almindelig fil');
  assert.equal(String(fund.efter), 'model = "o3"\n');
  assert.match(ud, /is not a plain file .*left untouched/);
});

// Review 5/12, nr. 7: rename ville bryde et haardt link (dotfiles-kopien bliver foraeldet) og overskrive en skrivebeskyttet fil.
test('#chatgpt: en skrivebeskyttet config.toml og en med flere haarde links roeres ikke', () => {
  const laast = chatgpt({ indhold: 'model = "o3"\n', mode: 0o444 });
  assert.equal(String(laast.fund.efter), 'model = "o3"\n');
  assert.match(laast.ud, /is read-only, so it was left untouched/);
  assert.match(laast.ud, selvLinjer);
  const linket = chatgpt({ indhold: 'model = "o3"\n', haardtLink: true });
  assert.equal(String(linket.fund.efter), 'model = "o3"\n');
  assert.equal(linket.fund.nyInode, false, 'filen blev udskiftet, saa det haarde link peger paa den gamle');
  assert.match(linket.ud, /has other hard links, so it was left untouched/);
});

test('#chatgpt: uden sidste linjeskift (ogsaa efter en kommentar) og med CRLF bliver tabellen sin egen linje', () => {
  for (const [foer, nl] of [['model = "o3"', '\n'], ['model = "o3" # slut', '\n'], ['model = "o3"\r\n', '\r\n']]) {
    const { fund } = chatgpt({ indhold: foer });
    const forventet = foer + (foer.endsWith('\n') ? '' : nl) + nl + CODEX_TABEL.replace(/\n/g, nl);
    assert.equal(String(fund.efter), forventet, JSON.stringify(foer));
  }
});

// Review 5/12, nr. 1: dataene skal vaere paa disken, foer navnet peger paa dem - ogsaa for en ny fil (link).
test('#chatgpt: den midlertidige fil fsync\'es, foer den tager config.toml\'s plads', () => {
  for (const indhold of ['model = "o3"\n', undefined]) {
    const { ud, fund } = chatgpt({ indhold, proeve: 'log' });
    const log = fund.proeveLog;
    const fsync = log.indexOf('fsync tmp');
    const paaPlads = log.findIndex((l) => l === 'rename tmp config.toml' || l === 'link tmp config.toml');
    assert.ok(paaPlads >= 0, `filen kom aldrig paa plads: ${log.join(' | ')}\n${ud}`);
    assert.ok(fsync >= 0 && fsync < paaPlads, `ingen fsync af den midlertidige fil foer den kom paa plads: ${log.join(' | ')}`);
    assert.ok(log.indexOf('write tmp') < fsync);
  }
});

// Review 5/12, nr. 5c: openSync's mode filtreres af umask (022 i proeven); kun chmod bagefter giver filen sin egen mode tilbage.
test('#chatgpt: en mode, umask ville aendre (0664), bevares', { skip: WIN }, () => {
  const { fund } = chatgpt({ indhold: 'model = "o3"\n', mode: 0o664, proeve: 'log' });
  assert.equal(String(fund.efter), 'model = "o3"\n\n' + CODEX_TABEL);
  assert.equal(fund.mode, 0o664);
});

// Review 5/12, nr. 6: en skrivning, der fejler halvvejs, maa ikke efterlade en halv kopi af konfigurationen i Codex-mappen.
test('#chatgpt: fejler skrivningen halvvejs (fuld disk), ryddes den midlertidige fil op, og filen er uaendret', () => {
  const foer = 'model = "o3"\n';
  const { status, ud, fund } = chatgpt({ indhold: foer, proeve: 'skrivefejl' });
  assert.equal(status, 0, ud);
  assert.equal(String(fund.efter), foer);
  assert.deepEqual(fund.tmpFiler, [], 'den halve midlertidige fil blev liggende');
  assert.match(ud, /could not be written, so it was left untouched/);
});

// Review 5/12, nr. 5a: har appen eller brugeren skrevet i filen, mens installeren arbejdede, er det deres udgave, der staar.
test('#chatgpt: aendres filen, mens installeren arbejder, staar den andens udgave', () => {
  const foer = 'model = "o3"\n';
  const { ud, fund } = chatgpt({ indhold: foer, proeve: 'aendr' });
  assert.equal(String(fund.efter), foer + '# appen skrev imens\n');
  assert.match(ud, /changed while it was being read, so it was left untouched/);
  assert.deepEqual(fund.tmpFiler, []);
});

// Review 5/12, nr. 10: en ny fil laegges med link, som fejler, hvis appen har oprettet filen i mellemtiden; rename ville overskrive.
test('#chatgpt: opretter appen config.toml i samme oejeblik, overskrives dens fil ikke', () => {
  const { ud, fund } = chatgpt({ proeve: 'kapl' });
  assert.equal(String(fund.efter), '# appens egen fil\n');
  assert.match(ud, /changed while it was being read, so it was left untouched/);
  assert.deepEqual(fund.tmpFiler, []);
});

// Review 5/12, nr. 5b: en fejl i skrivningen maa ikke faa installeren til at gaa ned, saa klienterne efter den ikke registreres.
test('#chatgpt: en skrivebeskyttet Codex-mappe giver en besked, og installeren fortsaetter med de andre klienter', { skip: WIN || ROD }, () => {
  const foer = 'model = "o3"\n';
  const { status, ud, fund, cursorEfter } = chatgpt({ indhold: foer, mappeMode: 0o500, cursor: true });
  assert.equal(status, 0, ud);
  assert.equal(String(fund.efter), foer);
  assert.match(ud, /could not be written, so it was left untouched/);
  assert.deepEqual(fund.tmpFiler, []);
  assert.ok(cursorEfter && JSON.parse(cursorEfter).mcpServers['browser-mcp'], `Cursor blev ikke registreret efter fejlen:\n${ud}`);
});

test('#chatgpt: CODEX_HOME bruges, naar den er sat, og en CODEX_HOME der ikke findes, oprettes ikke', () => {
  const { ud, fund } = chatgpt({ codexHome: true, indhold: 'model = "o3"\n' });
  assert.equal(String(fund.efter), 'model = "o3"\n\n' + CODEX_TABEL);
  assert.equal(fund.standardFilFindes, false, '~/.codex/config.toml blev skrevet, selv om CODEX_HOME peger et andet sted hen');
  assert.match(ud, /✅ Registered with Codex \(.*andet-codex.*config\.toml\)/);
  const mangler = chatgpt({ codexHome: true, mappe: false });
  assert.equal(mangler.fund.mappeFindes, false, 'CODEX_HOME-mappen blev oprettet');
  assert.equal(mangler.fund.standardFilFindes, false);
  assert.match(mangler.ud, /CODEX_HOME points to .*, which is not a folder, so nothing was written/);
});

test('#chatgpt: lykkes codex mcp add, roerer installeren ikke selv config.toml', () => {
  const foer = 'model = "o3"\n';
  const { ud, kald, fund } = chatgpt({ klienter: ['codex'], indhold: foer });
  assert.match(kald, /^codex mcp add browser-mcp -- npx @agent360\/browser-mcp@latest$/m);
  assert.match(ud, /✅ Registered with Codex \(codex mcp add\)/);
  assert.equal(String(fund.efter), foer, 'installeren skrev i config.toml, selv om codex mcp add lykkedes');
  assert.doesNotMatch(ud, /ChatGPT desktop app and Codex/);
});

// Review 5/12, nr. 5d: en codex, der findes men fejler, er Codex' egen sag; installeren skriver ikke selv uden om den.
test('#chatgpt: fejler codex mcp add, roerer installeren heller ikke selv config.toml', () => {
  const foer = 'model = "o3"\n';
  const { status, ud, kald, fund } = chatgpt({ klienter: ['codex'], fejler: ['codex'], indhold: foer });
  assert.equal(status, 0, ud);
  assert.match(kald, /^codex mcp add browser-mcp -- npx @agent360\/browser-mcp@latest$/m);
  assert.match(ud, /Codex is installed, but registration failed/);
  assert.equal(String(fund.efter), foer, 'installeren skrev i config.toml, selv om codex findes');
  assert.doesNotMatch(ud, registreret);
});

// (Maskinens egen /Applications/ChatGPT.app kan findes; saa skrives vejen i appen ud, men intet maa oprettes.)
test('#chatgpt: uden Codex-mappe oprettes hverken mappe eller fil', () => {
  const { status, ud, fund } = chatgpt({ mappe: false });
  assert.equal(status, 0, ud);
  assert.equal(fund.standardMappeFindes, false, '~/.codex blev oprettet uden at Codex eller appen findes');
  assert.doesNotMatch(ud, registreret);
});

// Appens formular har to felter, «Command to launch» og «Arguments» (Codex.app, maalt 5/12); hele linjen i det foerste ville ikke starte.
test('#chatgpt: findes appen men ikke Codex-mappen, oprettes intet, og vejen i appen skrives ud', { skip: process.platform !== 'darwin' && 'macOS only' }, () => {
  const { ud, fund } = chatgpt({ mappe: false, app: true });
  assert.equal(fund.standardMappeFindes, false, '~/.codex blev oprettet');
  assert.match(ud, /ChatGPT desktop app found, but .* does not exist, so nothing was written/);
  assert.match(ud, /Settings → MCP servers → Add server, STDIO,\n {3}Command to launch: npx · Arguments: @agent360\/browser-mcp@latest/);
});

// Review 5/12, nr. 12e: vejledningen, naar claude mangler, bad brugeren goere det i appen - i samme koersel, som bagefter
// skrev filen selv. Appens vej skrives kun ud, naar installeren ikke selv kan skrive.
test('#chatgpt: skriver installeren selv filen, beder den ikke ogsaa brugeren goere det i appen', () => {
  const { ud } = chatgpt({});
  assert.match(ud, /Could not register automatically \(the `claude` command was not found\)/);
  assert.match(ud, /✅ Registered with the ChatGPT desktop app and Codex/);
  assert.doesNotMatch(ud, /Add server/);
});

// SIKKERHED (20/10): paa Windows soeger cmd.exe og CreateProcess i arbejdsmappen foer PATH. En codex.bat i den mappe, brugeren
// koerer `install` fra, maa aldrig koere. Proeven koerer koerKlient fra cli.js med falsk platform, falsk PATH og falsk filsystem.
function klientKilde() {
  const kilde = readFileSync(cli, 'utf8');
  const i = kilde.indexOf('function koerKlient(');
  assert.ok(i >= 0, 'fandt ikke koerKlient i cli.js');
  let d = 0;
  // kroppen starter efter parameterlisten (`valg = {}` har sin egen kroelparentes)
  for (let k = kilde.indexOf(') {', i) + 2; k < kilde.length; k++) {
    if (kilde[k] === '{') d++;
    else if (kilde[k] === '}' && --d === 0) return kilde.slice(i, k + 1);
  }
  throw new Error('koerKlient: ingen afsluttende kroelparentes');
}
test('SIKKERHED (Windows): installeren koerer aldrig en klient fra arbejdsmappen, og finder klienterne under den', async () => {
  const { win32 } = await import('node:path');
  // Et falsk filsystem og en falsk PATH: koerKlient fra cli.js slaar selv op i PATH (R165), saa proeven bestemmer, hvilke filer
  // der findes, og ser hvad der koeres.
  const lav = ({ path, filer = [], mapper = [], aliaser = {}, appAlias = [], appAliasLink = [], doede = [], mappeLinks = [], mappeLinkKode = 'EPERM', wsl = [], utilgaengelige = [], cwd = 'C:\\proj', pathext = '.COM;.EXE;.BAT;.CMD', noegle = 'Path', comspec }) => {
    const kald = [];
    const tjekket = [];
    const execFileSync = (k, args, valg) => { kald.push({ k, args, valg }); return 'ok'; };
    const env = { SystemRoot: 'C:\\Windows', PATHEXT: pathext, [noegle]: path, ...(comspec ? { ComSpec: comspec } : {}) };
    const proc = { platform: 'win32', env, cwd: () => cwd };
    const lc = (x) => String(x).toLowerCase();
    // Som Windows: en relativ sti slaas op i arbejdsmappen, og et alias (8.3-navn, \\?\, junction) er samme mappe som sit maal.
    const aegte = (p) => {
      let r = win32.resolve(cwd, String(p));
      for (const [a, b] of Object.entries(aliaser)) if (lc(r) === lc(a) || lc(r).startsWith(lc(a) + '\\')) r = b + r.slice(a.length);
      return win32.resolve(r);
    };
    const kendte = new Set([cwd, ...mapper, ...utilgaengelige, ...[...filer, ...appAlias, ...appAliasLink, ...doede, ...mappeLinks, ...wsl].map((f) => win32.dirname(f))].map((m) => lc(aegte(m))));
    const realpathSync = { native: (p) => {
      // R167 (Astra): paa et netdrev kan realpath fejle med EACCES, selv om mappen og klienten findes.
      if (utilgaengelige.some((x) => lc(win32.resolve(x)) === lc(win32.resolve(cwd, String(p))))) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      const r = aegte(p); if (!kendte.has(lc(r))) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return r;
    } };
    const statSync = (f) => {
      const r = lc(aegte(f)); tjekket.push(r);
      // R168 (Opus): ogsaa isSymbolicLink, saa en regel ikke kan bestaa via en TypeError.
      if (filer.some((x) => lc(x) === r)) return { isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false };
      if (mapper.some((x) => lc(x) === r)) return { isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false };
      // R168 (Opus N5): et link til en mappe, stat ikke maa aabne (ACL), giver EPERM; lstat ser kun linket.
      if (mappeLinks.some((x) => lc(x) === r)) throw Object.assign(new Error(mappeLinkKode), { code: mappeLinkKode });
      // R170 (Astra/Opus O5): et WSL-symlink giver EACCES baade for stat og lstat - det er intet program.
      if (wsl.some((x) => lc(x) === r)) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      // R167 (Opus L3b): en libuv, der falder tilbage til lstat for en App Execution Alias, svarer stat med et link.
      if (appAliasLink.some((x) => lc(x) === r)) return { isFile: () => false, isDirectory: () => false, isSymbolicLink: () => true };
      const alias = appAlias.some((x) => lc(x) === r);   // en App Execution Alias kan ikke stat'es (Node #36790)
      throw Object.assign(new Error(alias ? 'EACCES' : 'ENOENT'), { code: alias ? 'EACCES' : 'ENOENT' });
    };
    // En App Execution Alias og et doedt symlink kan begge lstat'es, men ikke stat'es: aliaset giver EACCES, det doede link ENOENT.
    const lstatSync = (f) => [...appAlias, ...doede, ...mappeLinks].some((x) => lc(x) === lc(aegte(f))) ? { isDirectory: () => false, isSymbolicLink: () => true } : statSync(f);
    const existsSync = (f) => { try { statSync(f); return true; } catch { return false; } };
    const fn = new Function('execFileSync', 'process', 'join', 'dirname', 'resolve', 'isAbsolute', 'existsSync', 'statSync', 'lstatSync', 'realpathSync',
      `${klientKilde()}; return koerKlient;`)(execFileSync, proc, win32.join, win32.dirname, (...a) => win32.resolve(cwd, ...a), win32.isAbsolute, existsSync, statSync, lstatSync, realpathSync);
    return { fn, kald, tjekket };
  };
  const NPM = 'C:\\Users\\u\\AppData\\Roaming\\npm';
  // Windows' filsystem skelner ikke store og smaa bogstaver; endelsen kommer fra PATHEXT (.CMD).
  const lig = (faktisk, forventet, besked) => assert.equal(String(faktisk).toLowerCase(), String(forventet).toLowerCase(), besked);
  const koert = (h) => { h.fn('codex', ['mcp', 'add'], { stdio: 'pipe' }); assert.equal(h.kald.length, 1, 'netop én proces: klienten'); return h.kald[0]; };
  const ikke = (h, hvorfor) => { assert.throws(() => h.fn('codex', ['mcp'], {}), (e) => e.code === 'ENOENT', hvorfor); assert.deepEqual(h.kald, [], `${hvorfor} - og intet koeres`); };

  // Arbejdsmappen staar paa PATH og har en codex.bat: den springes over, og den rigtige klient koeres ved fuld sti.
  const a = koert(lav({ path: `C:\\proj;${NPM};C:\\Windows\\System32`, filer: ['C:\\proj\\codex.bat', `${NPM}\\codex.cmd`] }));
  lig(a.k, `"${NPM}\\codex.cmd"`, `klienten skal koeres ved den fundne fulde sti, fik ${a.k}`);
  assert.equal(a.valg.shell, 'C:\\Windows\\System32\\cmd.exe', `skallen skal vaere System32's cmd.exe, fik ${a.valg.shell}`);
  assert.equal(a.valg.env.NoDefaultCurrentDirectoryInExePath, '1');
  // Kun i arbejdsmappen, i en relativ PATH-post eller i arbejdsmappens node_modules (npx) = ikke installeret.
  ikke(lav({ path: 'C:\\proj', filer: ['C:\\proj\\codex.bat'] }), 'en klient der kun findes i arbejdsmappen, er ikke installeret');
  ikke(lav({ path: '.;bin;C:\\Windows\\System32', filer: ['C:\\proj\\codex.bat', 'C:\\proj\\bin\\codex.cmd'] }), 'en relativ PATH-post peger ind i arbejdsmappen');
  ikke(lav({ path: 'C:\\proj\\node_modules\\.bin', filer: ['C:\\proj\\node_modules\\.bin\\codex.cmd'] }), 'arbejdsmappens node_modules er arbejdsmappens');
  ikke(lav({ path: 'C:\\PROJ\\', filer: ['C:\\proj\\codex.bat'], cwd: 'c:\\proj' }), 'arbejdsmappen med anden skrivemaade');
  ikke(lav({ path: `${NPM};C:\\Windows\\System32`, filer: [] }), 'findes klienten ingen steder, er den ikke installeret');
  // R165 (Astra + Opus): fra hjemmemappen (PowerShells standard) og drevets rod ligger klienterne i UNDERMAPPER - de findes.
  for (const [cwd, mappe, fil] of [
    ['C:\\Users\\u', NPM, 'codex.cmd'],
    ['C:\\Users\\u\\', 'C:\\Users\\u\\.local\\bin', 'codex.exe'],
    ['C:\\', 'C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\bin', 'codex.cmd'],
  ]) {
    const k = koert(lav({ path: `${mappe};C:\\Windows\\System32`, filer: [`${mappe}\\${fil}`], cwd }));
    lig(k.k, `"${mappe}\\${fil}"`, `fra ${cwd} blev ${mappe}\\${fil} ikke fundet, eller stien blev ikke citeret`);
  }
  ikke(lav({ path: 'C:\\', filer: ['C:\\codex.bat'], cwd: 'C:\\' }), 'en codex.bat i drevets rod, naar install koerer fra roden');
  // R165 (Opus): en sti med ø (et dansk brugernavn) koeres som den er.
  const oe = koert(lav({ path: 'C:\\Users\\Søren\\AppData\\Roaming\\npm', filer: ['C:\\Users\\Søren\\AppData\\Roaming\\npm\\codex.cmd'] }));
  lig(oe.k, '"C:\\Users\\Søren\\AppData\\Roaming\\npm\\codex.cmd"');
  // R165 (Opus): npm's skript uden endelse ved siden af codex.cmd vaelges ikke; kun PATHEXT's endelser, i PATHEXT's raekkefoelge.
  lig(koert(lav({ path: NPM, filer: [`${NPM}\\codex`, `${NPM}\\codex.cmd`] })).k, `"${NPM}\\codex.cmd"`);
  lig(koert(lav({ path: NPM, filer: [`${NPM}\\codex.cmd`, `${NPM}\\codex.exe`] })).k, `"${NPM}\\codex.exe"`, '.EXE kommer foer .CMD i PATHEXT');
  // PATH's raekkefoelge afgoer, citerede poster virker, og variabelnavnet er uden forskel paa store og smaa bogstaver.
  lig(koert(lav({ path: `"C:\\A b";${NPM}`, filer: ['C:\\A b\\codex.cmd', `${NPM}\\codex.cmd`] })).k, '"C:\\A b\\codex.cmd"');
  lig(koert(lav({ path: NPM, filer: [`${NPM}\\codex.cmd`], noegle: 'PATH' })).k, `"${NPM}\\codex.cmd"`);
  // R166 (Astra): et traef skal vaere en fil. En MAPPE ved navn codex.exe (eller codex.cmd i en tidligere PATH-mappe) skygger ikke.
  lig(koert(lav({ path: 'C:\\tools', mapper: ['C:\\tools\\codex.exe'], filer: ['C:\\tools\\codex.cmd'] })).k, '"C:\\tools\\codex.cmd"');
  lig(koert(lav({ path: 'C:\\A;C:\\B', mapper: ['C:\\A', 'C:\\A\\codex.cmd'], filer: ['C:\\B\\codex.cmd'] })).k, '"C:\\B\\codex.cmd"');
  // R166 (Astra): et andet navn for arbejdsmappen er stadig arbejdsmappen - 8.3-navn, \\?\-sti, junction - og node_modules-roden er dens.
  ikke(lav({ path: 'C:\\LONGPR~1', filer: ['C:\\Long Project\\codex.bat'], cwd: 'C:\\Long Project', aliaser: { 'C:\\LONGPR~1': 'C:\\Long Project' } }), 'et 8.3-navn for arbejdsmappen');
  ikke(lav({ path: '\\\\?\\C:\\proj', filer: ['C:\\proj\\codex.bat'], aliaser: { '\\\\?\\C:\\proj': 'C:\\proj' } }), 'en \\\\?\\-sti til arbejdsmappen');
  ikke(lav({ path: 'C:\\link', filer: ['C:\\proj\\codex.bat'], aliaser: { 'C:\\link': 'C:\\proj' } }), 'en junction til arbejdsmappen');
  ikke(lav({ path: 'C:\\proj\\node_modules', filer: ['C:\\proj\\node_modules\\codex.cmd'] }), 'arbejdsmappens node_modules-rod');
  ikke(lav({ path: 'C:\\proj\\node_modules\\pakke\\bin', filer: ['C:\\proj\\node_modules\\pakke\\bin\\codex.cmd'] }), 'en mappe under arbejdsmappens node_modules');
  ikke(lav({ path: 'C:\\findes-ikke', filer: [] }), 'en PATH-mappe der ikke findes');
  // En App Execution Alias (WindowsApps) kan ikke stat'es, men er et program.
  const WA = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps';
  lig(koert(lav({ path: WA, appAlias: [`${WA}\\codex.exe`] })).k, `"${WA}\\codex.exe"`);
  lig(koert(lav({ path: WA, appAliasLink: [`${WA}\\codex.exe`] })).k, `"${WA}\\codex.exe"`, 'en App Execution Alias, som stat melder som link');
  // PATHEXT fra miljoeet afgoer raekkefoelgen (ikke en indbygget standard), og en endelse med bindestreg er en endelse.
  lig(koert(lav({ path: NPM, filer: [`${NPM}\\codex.cmd`, `${NPM}\\codex.exe`], pathext: '.CMD;.EXE' })).k, `"${NPM}\\codex.cmd"`);
  lig(koert(lav({ path: NPM, filer: [`${NPM}\\codex.my-ext`], pathext: '.MY-EXT' })).k, `"${NPM}\\codex.my-ext"`);
  // R166 (Opus): en drevrelativ post (C:bin) er ogsaa relativ til arbejdsmappen.
  ikke(lav({ path: 'C:bin', filer: ['C:\\proj\\bin\\codex.cmd'] }), 'en drevrelativ PATH-post');
  // R166 (Opus): npx laegger ogsaa forfaedrenes node_modules\.bin paa PATH, og C:\node_modules kan oprettes af enhver bruger.
  ikke(lav({ path: 'C:\\node_modules\\.bin', filer: ['C:\\node_modules\\.bin\\codex.cmd'], cwd: 'C:\\Users\\u' }), 'en forfaders node_modules\\.bin');
  ikke(lav({ path: 'C:\\Users\\node_modules\\.bin', filer: ['C:\\Users\\node_modules\\.bin\\codex.cmd'], cwd: 'C:\\Users\\u\\x' }), 'en anden forfaders node_modules\\.bin');
  // R166 (Opus): mappen foer endelsen - .cmd i foerste PATH-mappe slaar .exe i anden, som hos cmd.exe.
  lig(koert(lav({ path: 'C:\\A;C:\\B', filer: ['C:\\A\\codex.cmd', 'C:\\B\\codex.exe'] })).k, '"C:\\A\\codex.cmd"');
  // R166 (Opus): tomme PATHEXT-poster er ingen endelse - ellers kommer npm's skript uden endelse tilbage (N3).
  lig(koert(lav({ path: NPM, filer: [`${NPM}\\codex`, `${NPM}\\codex.cmd`], pathext: ';.COM;;.CMD;' })).k, `"${NPM}\\codex.cmd"`);
  // R166 (Opus): ComSpec fra miljoeet aendrer ikke skallen - den er System32's cmd.exe ved absolut sti.
  lig(koert(lav({ path: NPM, filer: [`${NPM}\\codex.cmd`], comspec: 'cmd.exe' })).valg.shell, 'C:\\Windows\\System32\\cmd.exe');
  // R167 (Astra): et doedt symlink er intet program - den gyldige codex.cmd ved siden af (eller i en senere mappe) vaelges.
  lig(koert(lav({ path: 'C:\\tools', doede: ['C:\\tools\\codex.exe'], filer: ['C:\\tools\\codex.cmd'] })).k, '"C:\\tools\\codex.cmd"');
  lig(koert(lav({ path: 'C:\\A;C:\\B', mapper: ['C:\\A'], doede: ['C:\\A\\codex.cmd'], filer: ['C:\\B\\codex.cmd'] })).k, '"C:\\B\\codex.cmd"');
  // R167 (Astra): filteret gaelder baade den skrevne og den aegte sti - en junction maa ikke foere node_modules\.bin uden om det.
  ikke(lav({ path: 'C:\\proj\\node_modules\\.bin', filer: ['C:\\proj\\payload\\codex.cmd'], aliaser: { 'C:\\proj\\node_modules\\.bin': 'C:\\proj\\payload' } }), 'node_modules\\.bin som junction til en anden mappe i projektet');
  ikke(lav({ path: 'C:\\proj\\node_modules\\.bin', filer: ['D:\\packages\\.bin\\codex.cmd'], aliaser: { 'C:\\proj\\node_modules': 'D:\\packages' } }), 'node_modules som junction til et andet drev');
  // R167 (Astra): arbejdsmappen sammenlignes ogsaa paa sin aegte sti - koeres install fra et 8.3-navn, er det lange navn stadig arbejdsmappen.
  ikke(lav({ path: 'C:\\Long Project', filer: ['C:\\Long Project\\codex.bat'], cwd: 'C:\\LONGPR~1', aliaser: { 'C:\\LONGPR~1': 'C:\\Long Project' } }), 'arbejdsmappens lange navn, naar install koerer fra 8.3-navnet');
  // R167 (Astra): kan realpath ikke laese en netdrevsmappe (EACCES), bruges den skrevne sti - klienten dér findes stadig.
  lig(koert(lav({ path: 'Z:\\bin', utilgaengelige: ['Z:\\bin'], filer: ['Z:\\bin\\codex.cmd'] })).k, '"Z:\\bin\\codex.cmd"');
  // R168 (Astra): hver regel ser begge stavemaader og er uden forskel paa store og smaa bogstaver.
  ikke(lav({ cwd: 'C:\\LONGPR~1', path: 'C:\\Long Project\\node_modules\\pkg\\bin', aliaser: { 'C:\\LONGPR~1': 'C:\\Long Project' },
    filer: ['C:\\Long Project\\node_modules\\pkg\\bin\\codex.cmd'] }), 'arbejdsmappen i 8.3-form, dens node_modules i lang form');
  ikke(lav({ cwd: 'R:\\proj', path: 'R:\\proj', utilgaengelige: ['R:\\proj'], filer: ['R:\\proj\\codex.bat'] }), 'arbejdsmappen, naar realpath ikke kan laese den');
  ikke(lav({ path: 'C:\\proj\\node_modules', aliaser: { 'C:\\proj\\node_modules': 'D:\\packages' }, filer: ['D:\\packages\\codex.cmd'] }), 'node_modules-roden som junction til et andet drev');
  ikke(lav({ path: 'C:\\x', aliaser: { 'C:\\x': 'C:\\proj\\NODE_MODULES\\pkg\\bin' }, filer: ['C:\\proj\\NODE_MODULES\\pkg\\bin\\codex.cmd'] }), 'et alias, hvis aegte sti staver node_modules med store bogstaver');
  ikke(lav({ cwd: 'C:\\Users\\u', path: 'C:\\NODE_MODULES\\.BIN', aliaser: { 'C:\\NODE_MODULES\\.BIN': 'C:\\pub\\x' }, filer: ['C:\\pub\\x\\codex.cmd'] }), 'NODE_MODULES\\.BIN med store bogstaver som junction');
  // R168 (Opus): kun App Execution Aliasens egen fejl (EACCES) giver lstat-vejen - et mappe-link (EPERM) eller et doedt link til en
  // server, der ikke svarer (UNKNOWN), er intet program, og den gyldige codex.cmd i en senere mappe vaelges.
  lig(koert(lav({ path: 'C:\\A;C:\\B', mapper: ['C:\\A'], mappeLinks: ['C:\\A\\codex.exe'], filer: ['C:\\B\\codex.cmd'] })).k, '"C:\\B\\codex.cmd"');
  // R169 (Opus): en rodrelativ post (\\tools) loeses mod arbejdsmappens drev - samme klasse som C:bin.
  ikke(lav({ cwd: 'F:\\project', path: '\\tools', filer: ['F:\\tools\\codex.cmd'] }), 'en rodrelativ PATH-post');
  // R170 (Astra): rodrelativ ogsaa med skraastreg og med gentagne separatorer (///tools, //), som normaliseres til \\tools og \\.
  ikke(lav({ cwd: 'F:\\project', path: '/tools', filer: ['F:\\tools\\codex.cmd'] }), '/tools');
  ikke(lav({ cwd: 'F:\\project', path: '///tools', filer: ['F:\\tools\\codex.cmd'] }), '///tools');
  ikke(lav({ cwd: 'F:\\project', path: '\\\\\\tools', filer: ['F:\\tools\\codex.cmd'] }), 'tre omvendte skraastreger foer tools');
  ikke(lav({ cwd: 'F:\\project', path: '//', filer: ['F:\\codex.cmd'] }), '//');
  // ... men UNC- og enhedsstier er ikke rodrelative: klienter dér findes.
  lig(koert(lav({ path: '\\\\srv\\share\\tools', filer: ['\\\\srv\\share\\tools\\codex.cmd'] })).k, '"\\\\srv\\share\\tools\\codex.cmd"');
  lig(koert(lav({ path: '//srv/share/tools', filer: ['\\\\srv\\share\\tools\\codex.cmd'] })).k, '"\\\\srv\\share\\tools\\codex.cmd"');
  lig(koert(lav({ path: '\\\\?\\C:\\tools', aliaser: { '\\\\?\\C:\\tools': 'C:\\tools' }, filer: ['C:\\tools\\codex.cmd'] })).k, '"\\\\?\\C:\\tools\\codex.cmd"');
  // R171 (Opus): ogsaa \\.\ og \\?\UNC\ er enhedsstier, ikke rodrelative - klienter dér findes.
  lig(koert(lav({ path: '\\\\.\\C:\\tools', aliaser: { '\\\\.\\C:\\tools': 'C:\\tools' }, filer: ['C:\\tools\\codex.cmd'] })).k, '"\\\\.\\C:\\tools\\codex.cmd"');
  lig(koert(lav({ path: '\\\\?\\UNC\\srv\\share\\tools', aliaser: { '\\\\?\\UNC\\srv\\share\\tools': '\\\\srv\\share\\tools' }, filer: ['\\\\srv\\share\\tools\\codex.cmd'] })).k, '"\\\\?\\UNC\\srv\\share\\tools\\codex.cmd"');
  // R171 (Astra): .bin-reglen gaelder segmentet node_modules - en mappe som my_node_modules\.bin er en almindelig mappe.
  lig(koert(lav({ path: 'C:\\my_node_modules\\.bin', filer: ['C:\\my_node_modules\\.bin\\codex.cmd'] })).k, '"C:\\my_node_modules\\.bin\\codex.cmd"');
  // R170 (Astra/Opus O5): et WSL-symlink (EACCES ogsaa paa lstat) springes over; den gyldige codex.cmd i en senere mappe vaelges.
  lig(koert(lav({ path: 'C:\\A;C:\\B', mapper: ['C:\\A'], wsl: ['C:\\A\\codex.exe'], filer: ['C:\\B\\codex.cmd'] })).k, '"C:\\B\\codex.cmd"');
  // R170 (Astra/Opus O9): kun arbejdsmappens node_modules og dens undermapper - ikke en soeskendemappe som node_modulesX.
  lig(koert(lav({ path: 'C:\\proj\\node_modulesX\\bin', filer: ['C:\\proj\\node_modulesX\\bin\\codex.cmd'] })).k, '"C:\\proj\\node_modulesX\\bin\\codex.cmd"');
  // R169 (Astra): ogsaa UNKNOWN (et doedt link til en server, der ikke svarer) for sig.
  lig(koert(lav({ path: 'C:\\A;C:\\B', mapper: ['C:\\A'], mappeLinks: ['C:\\A\\codex.exe'], mappeLinkKode: 'UNKNOWN', filer: ['C:\\B\\codex.cmd'] })).k, '"C:\\B\\codex.cmd"');
  // R169 (Astra, Opus N8): .bin-reglen gaelder ogsaa den aegte sti - et alias til en node_modules\.bin uden for projektet.
  ikke(lav({ path: 'C:\\alias', aliaser: { 'C:\\alias': 'D:\\shared\\node_modules\\.bin' }, filer: ['D:\\shared\\node_modules\\.bin\\codex.cmd'] }), 'et alias til en node_modules\\.bin uden for projektet');
  // R168 (Opus N3): install koert fra drevets rod - C:\node_modules og dens undermapper er arbejdsmappens.
  ikke(lav({ cwd: 'C:\\', path: 'C:\\node_modules\\pkg\\bin', filer: ['C:\\node_modules\\pkg\\bin\\codex.cmd'] }), 'C:\\node_modules\\pkg\\bin, naar install koerer fra roden');
  // Opslaget starter ingen proces (heller ikke where.exe): det eneste kald er klienten.
  const t = lav({ path: `C:\\proj;${NPM}`, filer: [`${NPM}\\codex.cmd`] });
  koert(t);
  assert.ok(!t.tjekket.some((f) => /^c:\\proj\\/i.test(f)), `opslaget kiggede i arbejdsmappen: ${t.tjekket.join(', ')}`);
});

test('klienter der ikke findes, roeres ikke og kaldes ikke registreret', () => {
  const { status, ud, kald, cursorEfter, desktopEfter, desktopMappeFindes } = installer({});
  assert.equal(status, 0, ud);
  assert.equal(kald, '');
  assert.equal(cursorEfter, null, 'en Cursor-fil blev oprettet uden at Cursor findes');
  // #124: uden Claude Desktops mappe oprettes hverken mappe eller fil
  assert.equal(desktopEfter, null, 'en Claude Desktop-fil blev oprettet uden at Claude Desktop findes');
  assert.equal(desktopMappeFindes, false, 'Claude Desktops mappe blev oprettet uden at Claude Desktop findes');
  assert.doesNotMatch(ud, /Registered with (Codex|Cursor|VS Code|Claude Desktop)/, 'installationen paastod en registrering der ikke skete');
  // R163 (Opus): paa Windows gav en manglende codex et ikke-nul exit fra cmd.exe i stedet for ENOENT, og installeren skrev
  // «Codex is installed, but registration failed» til hver Windows-bruger uden Codex.
  assert.doesNotMatch(ud, /Codex is installed/, 'installationen paastod at Codex er installeret, selv om den ikke findes');
});

// MAALT 13/9 paa den KOLDE sti, som en ny bruger gaar den: `npx @agent360/browser-mcp --version`
// faldt igennem til hjaelpeteksten. Det er praecis den kommando en bruger koerer naar de melder
// en fejl, og de fik et afsnit uden et eneste tal i. Vi bad dem om versionen i fejl-skabelonen
// og gav dem ingen maade at finde den paa.
test('--version skriver pakkens version, ikke hjaelpeteksten', () => {
  const forventet = JSON.parse(readFileSync(join(rod, 'mcp-server/package.json'), 'utf8')).version;
  for (const flag of ['--version', '-v']) {
    const r = spawnSync(process.execPath, [cli, flag], { encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, `${flag} gav exit ${r.status}`);
    assert.equal(r.stdout.trim(), forventet,
      `${flag} skrev ikke versionen. En bruger der skal oplyse sin version, faar ${JSON.stringify(r.stdout.slice(0, 60))}`);
    assert.doesNotMatch(r.stdout, /Usage:/,
      `${flag} skriver stadig hele hjaelpeteksten - tallet drukner i den`);
  }
});

test('hjaelpeteksten naevner --version, ellers finder ingen den', () => {
  const r = spawnSync(process.execPath, [cli, 'sludder'], { encoding: 'utf8', timeout: 30000 });
  assert.match(r.stdout, /--version/, 'hjaelpeteksten fortaeller ikke at flaget findes');
});
