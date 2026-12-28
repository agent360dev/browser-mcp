#!/usr/bin/env node

/**
 * Browser MCP CLI - put the extension on disk + register the MCP server
 *
 * Usage:
 *   npx @agent360/browser-mcp install                     - extension files + register server
 *   npx @agent360/browser-mcp install --skip-extension    - register the server only
 *   npx @agent360/browser-mcp                             - start MCP server (the client calls this)
 *
 * Registration goes through `claude mcp add`, i.e. Claude Code's own command. An earlier
 * version wrote ~/.claude/mcp.json directly - Claude Code does not read that path, so the
 * install silently did nothing while printing success.
 */

import { existsSync, mkdirSync, cpSync, readFileSync, writeFileSync, statSync, lstatSync, realpathSync, renameSync, unlinkSync, chmodSync,
  openSync, writeSync, fsyncSync, closeSync, linkSync } from 'fs';
import { execFileSync } from 'child_process';
import { dirname, join, resolve, isAbsolute } from 'path';
import { fileURLToPath } from 'url';
import { homedir } from 'os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = dirname(__dirname); // mcp-server/
const command = process.argv[2];
const skipExtension = process.argv.includes('--skip-extension');
// Serverdefinitionen alle klienter registreres med. Staar her, fordi install() koeres straks nedenfor.
const SERVER_NAVN = 'browser-mcp';
const SERVER_KOMMANDO = 'npx';
const SERVER_ARGS = ['@agent360/browser-mcp@latest'];
// Claude Desktop paa Mac starter serveren i «/», og en rod begraenser intet, saa filkald afvises. Dér gaar opsaetningen selv
// ind i en mappe (samme linje som i vejledningen til Claude Desktop).
const MAC_DESKTOP_ARGS = ['-c', `mkdir -p "$HOME/browser-mcp-files" && cd "$HOME/browser-mcp-files" && exec npx ${SERVER_ARGS[0]}`];
// De to ventetider: et spoergsmaal til brugeren maa ikke doe efter Codex' 60 sekunder, og npx maa faa tid til at hente.
const CODEX_TIDER = 'tool_timeout_sec = 180\nstartup_timeout_sec = 60\n';
// Den tabel, `codex mcp add` skriver i Codex' config.toml - ChatGPT-desktopappen laeser samme fil.
const CODEX_UDEN_TIDER = `[mcp_servers.${SERVER_NAVN}]\ncommand = ${JSON.stringify(SERVER_KOMMANDO)}\n`
  + `args = [${SERVER_ARGS.map((a) => JSON.stringify(a)).join(', ')}]\n`;
// Den tabel, installeren selv skriver og viser.
const CODEX_TABEL = CODEX_UDEN_TIDER + CODEX_TIDER;

if (command === '--version' || command === '-v') {
  // MAALT 13/9: `--version` faldt igennem til hjaelpeteksten. Det er det foerste en bruger
  // koerer naar de melder en fejl, og de fik et afsnit uden et eneste tal i.
  console.log(JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8')).version);
} else if (command === 'install') {
  install({ skipExtension });
} else if (!command) {
  // No subcommand = start MCP server (Claude Code calls this)
  // Auto-update extension files if installed via npx
  autoUpdateExtension();
  await import('../index.js');
} else {
  console.log(`
Browser MCP by Agent360 - control your real Chrome from Claude Code

Usage:
  npx @agent360/browser-mcp install                   Extension files + register the server
  npx @agent360/browser-mcp install --skip-extension  Register the server only
                                                      (use this if you installed the
                                                       extension from the Chrome Web Store)
  npx @agent360/browser-mcp                           Start MCP server (called by your client)
  npx @agent360/browser-mcp --version                 Print the installed version

Docs: https://github.com/agent360dev/browser-mcp
`);
}

// Register the server with Claude Code using Claude Code's own CLI. Writing a config file
// ourselves is what broke before: ~/.claude/mcp.json is not a path Claude Code reads, so the
// entry never took effect. `claude mcp add` writes wherever the installed version keeps it.
// FUNDET 19/9: `koerKlient('codex', ...)` kan ikke koere `codex.cmd`. Paa Windows er
// baade Codex, VS Code's `code` og Claude Code .cmd-attrapper - npm-installerede CLI'er
// er det altid - og uden `shell: true` finder Node kun rigtige .exe-filer. Kaldet fejlede
// med ENOENT, som koden herunder laeser som "klienten er ikke installeret", saa `install`
// fortalte hver eneste Windows-bruger at de skulle konfigurere i haanden. Tavst: ingen
// advarsel, bare en klient der aldrig blev fundet.
//
// Windows-jobbet i CI havde faktisk fanget det hele tiden. Fejlen laa bare mellem fire
// andre roede proever der ALLE var maale-fejl, saa den forsvandt i stoejen.
//
// shell:true paa Windows kraever citerede argumenter - vores er konstanter og en
// JSON-streng, og den sidste indeholder tegn cmd.exe ellers ville aede.
function koerKlient(kommando, args, valg = {}) {
  // platformen laeses INDE i funktionen. Filen advarer selv om at install() koeres foer
  // de nederste linjer er naaet, og en modul-const i den doedzone kaster en ReferenceError
  // som try/catch'en herunder laeser som "klienten er ikke installeret" - samme tavse fejl
  // vi er ved at rette, bare med en ny aarsag.
  if (process.platform !== 'win32') return execFileSync(kommando, args, valg);
  // R163 (Opus, 20/10): gennem cmd.exe er en manglende klient et ikke-nul exit, ikke ENOENT, og installeren skrev «Codex is
  // installed, but registration failed» til hver Windows-bruger uden Codex. Kommandoen slaas derfor op foerst; findes den ikke,
  // er svaret ENOENT som paa macOS og Linux.
  // SIKKERHED (20/10): cmd.exe og CreateProcess soeger i arbejdsmappen foer PATH. En codex.bat i den mappe, brugeren koerer
  // `install` fra, maa aldrig koere. Opslaget sker derfor her, i PATH's absolutte mapper med PATHEXT's endelser - aldrig i
  // arbejdsmappen selv eller i dens node_modules (npx laegger node_modules\.bin paa PATH) - og klienten koeres ved den fundne
  // fulde sti gennem System32's cmd.exe med NoDefaultCurrentDirectoryInExePath.
  // R165 (Astra + Opus): where.exe's tekst bruges ikke: den kommer i konsollens tegntabel (en sti med ø blev oedelagt), dens
  // foerste linje kan vaere npm's skript uden endelse, og et praefiks-filter paa den afviste klienter under hjemmemappen.
  // R166 (Astra): mapperne sammenlignes paa deres aegte sti (realpath: 8.3-navne, \\?\-stier og junctions til arbejdsmappen er
  // samme mappe), og et traef skal vaere en fil - en mappe ved navn codex.exe maa ikke skygge for codex.cmd. En App Execution
  // Alias kan ikke stat'es (EACCES), men lstat'es; den regnes som et program.
  const system32 = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const env = { ...process.env, ...(valg.env || {}), NoDefaultCurrentDirectoryInExePath: '1' };
  const variabel = (navn) => { const k = Object.keys(env).find((x) => x.toUpperCase() === navn); return k ? String(env[k]) : ''; };
  // R167 (Astra): filteret gaelder baade den skrevne og den aegte sti - en junction maa ikke foere node_modules\.bin uden om det - og
  // kan realpath ikke laese en mappe (EACCES paa et netdrev), bruges den skrevne. Kun en adgangsfejl (App Execution Alias) giver
  // lstat-vejen; et doedt symlink (ENOENT) er intet program.
  const aegte = (p) => { try { return realpathSync.native(p).toLowerCase(); } catch { return null; } };
  const skrevet = (p) => resolve(p).toLowerCase();
  const arbejdsmapper = [...new Set([skrevet(process.cwd()), aegte(process.cwd())].filter(Boolean))];
  const arbejdsmappens = (m) => m.endsWith('\\node_modules\\.bin') || arbejdsmapper.some((a) => {
    const nodeModules = a.replace(/\\$/, '') + '\\node_modules';
    return m === a || m === nodeModules || m.startsWith(nodeModules + '\\');
  });
  const erProgram = (f) => {
    // R167 (Opus L3b): en libuv, der selv falder tilbage til lstat for en App Execution Alias, svarer stat med et link.
    try { const s = statSync(f); return s.isFile() || s.isSymbolicLink(); } catch (err) {
      // R168 (Opus): kun App Execution Aliasens egen fejl (EACCES); EPERM og UNKNOWN kommer ogsaa fra mappe-links og doede links.
      if (!err || err.code !== 'EACCES') return false;
      try { return !lstatSync(f).isDirectory(); } catch { return false; }
    }
  };
  const endelser = (variabel('PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.trim()).filter((e) => /^\.[^\s\\/:*?"<>|.]+$/.test(e));
  let sti = null;
  for (const post of variabel('PATH').split(';')) {
    const mappe = post.trim().replace(/^"(.*)"$/, '$1');
    // En relativ post (bin, C:bin) peger ind i arbejdsmappen, en rodrelativ (\tools) ind i dens drev - R169 (Opus). Posten
    // vurderes normaliseret, saa ///tools og // (som join goer til \tools og \) ogsaa er rodrelative - R170 (Astra); UNC og \\?\ er ikke.
    const normal = mappe && join(mappe);
    if (!mappe || !isAbsolute(normal) || /^[\\/](?![\\/])/.test(normal)) continue;
    // Arbejdsmappen, dens node_modules og - R166 (Opus) - enhver node_modules\.bin: npx laegger hver forfaders paa PATH, og
    // C:\node_modules kan oprettes af enhver bruger.
    if ([skrevet(mappe), aegte(mappe) || skrevet(mappe)].some(arbejdsmappens)) continue;
    sti = endelser.map((e) => join(mappe, kommando + e)).find(erProgram);
    if (sti) break;
  }
  if (!sti) throw Object.assign(new Error(`${kommando} is not on PATH`), { code: 'ENOENT' });
  const citer = (a) => '"' + String(a).replace(/(["\\])/g, '\\$1') + '"';
  // En Windows-sti kan ikke indeholde anfoerselstegn; den citeres uden escaping (citer fordobler \\, som ville bryde \\\\server\\-stier).
  return execFileSync(`"${sti}"`, args.map(citer), { ...valg, env, shell: join(system32, 'cmd.exe') });
}

function registerWithClaudeCode() {
  try {
    koerKlient('claude', ['mcp', 'add', '--scope', 'user', 'browser-mcp',
                            '--', 'npx', '@agent360/browser-mcp@latest'],
                 { stdio: 'pipe' });
    console.log('✅ Registered with Claude Code (claude mcp add --scope user)');
    return true;
  } catch (err) {
    const msg = String(err && (err.stderr || err.message) || '');
    if (/already exists/i.test(msg)) {
      console.log('✅ Already registered with Claude Code - nothing to do');
      return true;
    }
    // `claude` not on PATH, or a different client entirely. Do not pretend it worked.
    console.log('⚠️  Could not register automatically (the `claude` command was not found).');
    console.log('   Register the server yourself - Claude Code:');
    console.log('     claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest');
    console.log('   Codex:');
    console.log('     codex mcp add browser-mcp -- npx @agent360/browser-mcp@latest');
    console.log('   Cursor / VS Code / other - add to that client\'s MCP config:');
    console.log('     {"mcpServers": {"browser-mcp": {"command": "npx", "args": ["@agent360/browser-mcp@latest"]}}}');
    console.log('   Guides: https://browsermcp.dev/docs/install-claude-code/');
    return false;
  }
}

// Plan 8.2 (11/9): Codex, VS Code og Cursor registreres ogsaa. Samme lektie som ovenfor: klientens EGEN kommando hvor den
// findes, og kun klienter der faktisk er installeret. En klient der ikke findes, roeres ikke og kaldes ikke registreret.
// (SERVER_NAVN, SERVER_KOMMANDO og SERVER_ARGS staar oeverst: install() koeres foer filens nederste linjer er naaet.)

function registerWithCodex() {
  // MAALT 28/12 (codex-cli 0.164.0): `codex mcp add` ERSTATTER en post, der findes - ventetider, enabled, env og kommentarer
  // forsvinder. Derfor laeses filen foerst, og kommandoen kaldes kun, naar der sikkert ikke staar en post i forvejen.
  const fil = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml');
  const fund = {};
  let status = null;
  try {
    if (!statSync(fil).isFile()) throw new Error('not a file');   // a pipe would hold the read forever
    status = codexTomlStatus(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(fil)), fund);
  } catch (err) {
    if (err && err.code === 'ENOENT') status = 'tilfoej';
  }
  try {
    if (status !== 'tilfoej') {
      // er Codex her slet ikke, er det ChatGPT-desktopappens vej
      try { koerKlient('codex', ['--version'], { stdio: 'pipe' }); } catch (err) { if (err && err.code === 'ENOENT') return null; }
      if (status === 'findes') { meldFindes(fil, fund); return true; }
      console.log(`⚠️  ${fil} could not be read safely, so codex mcp add was not run (it replaces an existing entry).`);
      console.log('   Make sure the file has these lines:');
      for (const linje of CODEX_TABEL.trimEnd().split('\n')) console.log(`     ${linje}`);
      return false;
    }
    koerKlient('codex', ['mcp', 'add', SERVER_NAVN, '--', SERVER_KOMMANDO, ...SERVER_ARGS], { stdio: 'pipe' });
    console.log('✅ Registered with Codex (codex mcp add)');
    saetVentetider(fil);
    return true;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;   // Codex er ikke installeret
    const msg = String(err && (err.stderr || err.message) || '');
    if (/already exists/i.test(msg)) {
      console.log('✅ Already registered with Codex - nothing to do');
      return true;
    }
    console.log('⚠️  Codex is installed, but registration failed. Run: codex mcp add browser-mcp -- npx @agent360/browser-mcp@latest');
    return false;
  }
}

function registerWithVSCode() {
  let hjaelp;
  try {
    hjaelp = String(koerKlient('code', ['--help'], { stdio: 'pipe' }));
  } catch {
    return null;   // VS Code's `code` er ikke paa PATH
  }
  // Kun versioner der kender flaget, faar det - en aeldre `code` ville aabne et vindue med JSON'en som filnavn.
  if (!/--add-mcp/.test(hjaelp)) {
    console.log('⚠️  VS Code found, but this version cannot add MCP servers from the command line. Use "Add to VS Code" in the README.');
    return false;
  }
  try {
    koerKlient('code', ['--add-mcp', JSON.stringify({ name: SERVER_NAVN, command: SERVER_KOMMANDO, args: SERVER_ARGS })], { stdio: 'pipe' });
    console.log('✅ Registered with VS Code (code --add-mcp)');
    return true;
  } catch {
    console.log('⚠️  VS Code registration failed. Use "Add to VS Code" in the README.');
    return false;
  }
}

// En klient uden egen kommando: dens JSON-fil med `mcpServers` flettes, og alt andet i den bevares. Findes klientens mappe
// ikke, er klienten ikke installeret, og intet roeres (null). En fil, der ikke kan laeses som et objekt, overskrives aldrig.
function fletMcpFil(klient, mappe, fil) {
  if (!existsSync(mappe)) return null;
  const roerIkke = () => {
    console.log(`⚠️  ${klient} found, but ${fil} could not be read, so it was left untouched. Add browser-mcp there yourself.`);
    return false;
  };
  let cfg = {};
  if (existsSync(fil)) {
    try { cfg = JSON.parse(readFileSync(fil, 'utf8')); } catch { return roerIkke(); }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return roerIkke();
    if (cfg.mcpServers !== undefined && (!cfg.mcpServers || typeof cfg.mcpServers !== 'object' || Array.isArray(cfg.mcpServers))) return roerIkke();
  }
  cfg.mcpServers = cfg.mcpServers || {};
  const entry = serverEntry(klient);
  const existing = cfg.mcpServers[SERVER_NAVN];
  // On a Mac, Claude Desktop: a key that is there but holds null, false, 0 or "" is still an entry. It is not replaced.
  if (klient === 'Claude Desktop' && process.platform === 'darwin' && Object.hasOwn(cfg.mcpServers, SERVER_NAVN) && !existing) {
    console.log(`⚠️  ${klient} found, but the browser-mcp entry in ${fil} is not a server definition, so it was left untouched. Fix or remove it, then run install again.`);
    return false;
  }
  if (existing) {
    if (!needsAppdata(existing, entry)) {
      console.log(lacksMacFolder(existing, entry)
        ? `✅ Already registered with ${klient}. On a Mac, saving and uploading files needs a folder: https://browsermcp.dev/docs/install-claude-desktop/#saving-and-uploading-files-on-a-mac`
        : `✅ Already registered with ${klient} - nothing to do`);
      return true;
    }
    // Our own entry from an earlier install, still without the APPDATA it needs on Windows: add that one key, keep the rest.
    cfg.mcpServers[SERVER_NAVN] = { ...existing, env: { ...existing.env, ...entry.env } };
    writeFileSync(fil, JSON.stringify(cfg, null, 2) + '\n');
    console.log(`✅ Added APPDATA to the browser-mcp entry for ${klient} (${fil})`);
    return true;
  }
  cfg.mcpServers[SERVER_NAVN] = entry;
  writeFileSync(fil, JSON.stringify(cfg, null, 2) + '\n');
  console.log(`✅ Registered with ${klient} (${fil})`);
  return true;
}

// The entry written into a client's `mcpServers`. Claude Desktop on Windows can fail with "ENOENT" and `${APPDATA}` in a path:
// the MCP docs (modelcontextprotocol.io, connect-local-servers) tell the user to add the expanded %APPDATA% to the server's `env`.
// So that entry carries env.APPDATA, only on win32 and only when APPDATA is set. Other clients and platforms get no env.
function serverEntry(klient) {
  if (klient === 'Claude Desktop' && process.platform === 'darwin') return { command: '/bin/sh', args: MAC_DESKTOP_ARGS };
  const entry = { command: SERVER_KOMMANDO, args: SERVER_ARGS };
  if (klient === 'Claude Desktop' && process.platform === 'win32' && process.env.APPDATA) entry.env = { APPDATA: process.env.APPDATA };
  return entry;
}

// True when `entry` is the Mac one and the entry in the file is the plain npx one, which names no folder. It is not rewritten:
// nothing in the file says who wrote it. install only says what is missing.
function lacksMacFolder(existing, entry) {
  return entry.command === '/bin/sh' && existing.command === SERVER_KOMMANDO
    && JSON.stringify(existing.args) === JSON.stringify(SERVER_ARGS) && existing.cwd === undefined;
}

// True when an entry that is already in the file is exactly ours (same command and args) and lacks the env.APPDATA `entry` has.
// A server entry of the user's own (another command or args), and an entry with its own APPDATA, are never changed.
function needsAppdata(existing, entry) {
  if (!entry.env || !existing || typeof existing !== 'object') return false;
  if (existing.command !== entry.command || JSON.stringify(existing.args) !== JSON.stringify(entry.args)) return false;
  if (existing.env === undefined) return true;
  if (!existing.env || typeof existing.env !== 'object' || Array.isArray(existing.env)) return false;
  return !Object.keys(existing.env).some((k) => k.toUpperCase() === 'APPDATA');
}

// Cursor har ingen kommando. Dens globale fil er ~/.cursor/mcp.json.
function registerWithCursor() {
  const mappe = join(homedir(), '.cursor');
  return fletMcpFil('Cursor', mappe, join(mappe, 'mcp.json'));
}

// #124: Claude Desktop har heller ingen kommando. Filen ligger i Electrons appData-mappe under «Claude»: macOS
// ~/Library/Application Support, Windows %APPDATA%, Linux $XDG_CONFIG_HOME eller ~/.config (Electrons egen regel).
// Filen indeholder ogsaa appens egne indstillinger; de bevares. Appen laeser den kun ved start, saa den skal genstartes.
function claudeDesktopMappe() {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Claude');
  if (process.platform === 'win32') return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Claude');
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Claude');
}

function registerWithClaudeDesktop() {
  const mappe = claudeDesktopMappe();
  return fletMcpFil('Claude Desktop', mappe, join(mappe, 'claude_desktop_config.json'));
}

// En post, der findes, roeres aldrig. Kun stien er set, ikke om posten virker (fx enabled = false), saa der staar ikke «registered».
function meldFindes(fil, fund) {
  console.log(`✅ browser-mcp is already in ${fil} - left as it is`);
  if (fund.frist) return;
  const tider = CODEX_TIDER.trimEnd().split('\n').filter(l => !fund.startfrist || !l.startsWith('startup_timeout_sec'));
  if (fund.hoved === undefined) {
    // inline-tabel eller punktnoegler: en [tabel] oven i dem ville goere filen ugyldig
    console.log(`   It sets no tool_timeout_sec. Add these where the entry is written (inside { } they are separated by commas);`);
    console.log(`   do not add a [mcp_servers.${SERVER_NAVN}] table: ${tider.join(', ')}`);
    return;
  }
  console.log(`   It sets no tool_timeout_sec. Add the missing waiting times in its [mcp_servers.${SERVER_NAVN}] table:`);
  for (const linje of tider) console.log(`     ${linje}`);
}

// ChatGPT-desktopappen, Codex CLI og Codex' IDE-udvidelse deler én fil: config.toml i Codex-mappen, ~/.codex eller $CODEX_HOME
// (OpenAI, learn.chatgpt.com/docs/extend/mcp og /docs/config-file/environment-variables, laest 4/12). Uden `codex` paa PATH
// skrives den tabel, `codex mcp add` ville have skrevet (command + args, codex-rs document_helpers.rs), direkte i filen:
//   · kun naar Codex-mappen findes - den oprettes aldrig (Codex kraever selv, at en sat CODEX_HOME findes)
//   · kun ved at tilfoeje til sidst: hver byte, der stod i filen, staar der bagefter, og et manglende sidste linjeskift
//     tilfoejes, foer tabellen kommer
//   · atomisk (midlertidig fil, fsync, rename) med filens egen mode; en ny fil faar 0600 og laegges med link, saa en fil, appen
//     naar at oprette i samme oejeblik, ikke overskrives
//   · staar browser-mcp der allerede, i enhver form, roeres filen ikke
//   · en skrivebeskyttet fil eller en fil med flere haarde links roeres ikke (rename ville bryde linket eller beskyttelsen)
// Der er ingen TOML-afhaengighed. codexTomlStatus() laeser kun strukturen og svarer null ved tvivl; saa roeres filen ikke,
// og linjerne skrives ud til brugeren.
// (CODEX_TABEL staar oeverst sammen med serverdefinitionen.)

// 'findes' (browser-mcp staar der i en eller anden form), 'tilfoej' (en ny tabel til sidst er gyldig og aendrer intet andet)
// eller null (filen kan ikke laeses sikkert). Laeser tabeloverskrifter og noegler, og springer vaerdier over - strenge, ogsaa
// flerlinjede, arrays og inline-tabeller - saa en overskrift i en streng eller en kommentar ikke tages for en rigtig.
// fund.frist saettes, naar vores post har sin egen tool_timeout_sec.
function codexTomlStatus(t, fund = {}) {
  // Kontroltegn (undtagen tab og linjeskift) er ugyldige overalt i TOML, ogsaa i strenge og kommentarer.
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(t)) return null;
  let i = t.charCodeAt(0) === 0xfeff ? 1 : 0;
  let tabel = [];
  let findes = false;
  const set = new Map();   // [tabel]-overskrifter, der er set: to ens goer filen ugyldig
  // true/false, inf/nan, heltal (ogsaa 0x/0o/0b), kommatal, datoer og klokkeslaet (en dato kan have ét mellemrum foer klokkeslaettet)
  const SKALAR = new RegExp('^(?:true|false|[+-]?(?:inf|nan)|[+-]?(?:0|[1-9](?:_?\\d)*)(?:\\.\\d(?:_?\\d)*)?(?:[eE][+-]?\\d(?:_?\\d)*)?'
    + '|0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*'
    + '|\\d{4}-\\d{2}-\\d{2}(?:[Tt ]\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?(?:[Zz]|[+-]\\d{2}:\\d{2})?)?|\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?)$');
  const ws = () => { while (t[i] === ' ' || t[i] === '\t') i++; };
  const linjeslut = () => {   // mellemrum, evt. en kommentar, og saa et linjeskift eller filens slutning
    ws();
    if (t[i] === '#') while (i < t.length && t[i] !== '\n') i++;
    if (i >= t.length) return true;
    if (t[i] === '\n') { i++; return true; }
    if (t[i] === '\r' && t[i + 1] === '\n') { i += 2; return true; }
    return false;
  };
  const BAR = /[A-Za-z0-9_-]+/y;
  const ESC = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
  // a.b."c".'d' -> ['a', 'b', 'c', 'd']. En '…'-noegle har ingen escapes (Codex' projektnoegler paa Windows:
  // [projects.'C:\Users\u\proj']); i en "…"-noegle afkodes de, saa "browser\u002dmcp" er browser-mcp. Et escape, TOML 1.0
  // ikke kender, eller et linjeskift i noeglen giver null.
  const noegle = () => {
    const dele = [];
    for (;;) {
      ws();
      if (t[i] === "'") {
        const slut = t.indexOf("'", i + 1);
        if (slut < 0) return null;
        const del = t.slice(i + 1, slut);
        if (/[\r\n]/.test(del)) return null;
        dele.push(del);
        i = slut + 1;
      } else if (t[i] === '"') {
        let del = '';
        let j = i + 1;
        for (;;) {
          const c = t[j];
          if (c === undefined || c === '\n' || c === '\r') return null;
          if (c === '"') break;
          if (c === '\\') {
            const e = t[j + 1];
            if (ESC[e] !== undefined) { del += ESC[e]; j += 2; continue; }
            const laengde = e === 'u' ? 4 : e === 'U' ? 8 : 0;
            const hex = t.slice(j + 2, j + 2 + laengde);
            if (!laengde || !/^[0-9A-Fa-f]+$/.test(hex) || hex.length !== laengde) return null;
            const kode = parseInt(hex, 16);
            if (kode > 0x10ffff || (kode >= 0xd800 && kode <= 0xdfff)) return null;
            del += String.fromCodePoint(kode);
            j += 2 + laengde;
            continue;
          }
          del += c;
          j++;
        }
        dele.push(del);
        i = j + 1;
      } else {
        BAR.lastIndex = i;
        const m = BAR.exec(t);
        if (!m) return null;
        dele.push(m[0]);
        i += m[0].length;
      }
      ws();
      if (t[i] !== '.') return dele;
      i++;
    }
  };
  const streng = () => {   // i staar paa " eller '; flytter i forbi strengen, false hvis den ikke slutter
    const q = t[i];
    const tre = q + q + q;
    let j;
    if (t.startsWith(tre, i)) {
      for (j = i + 3; j < t.length;) {
        if (q === '"' && t[j] === '\\') { j += 2; continue; }
        if (t.startsWith(tre, j)) {
          j += 3;
          for (let n = 0; n < 2 && t[j] === q; n++) j++;   // op til to anfoerselstegn lige foer slutningen hoerer til indholdet
          i = j;
          return true;
        }
        j++;
      }
      return false;
    }
    for (j = i + 1; j < t.length && t[j] !== '\n' && t[j] !== '\r';) {
      if (q === '"' && t[j] === '\\') { j += 2; continue; }
      if (t[j] === q) { i = j + 1; return true; }
      j++;
    }
    return false;
  };
  // en noegle direkte i en inline-tabel; i flyttes ikke, saa loekken i vaerdi() laeser den selv bagefter
  let iVores = false;
  const inlineNoegle = () => {
    const start = i;
    const n = noegle();
    if (iVores && n && n.length === 1 && n[0] === 'tool_timeout_sec') fund.frist = true;
    if (iVores && n && n.length === 1 && n[0] === 'startup_timeout_sec') fund.startfrist = true;
    i = start;
  };
  const vaerdi = () => {
    if (t[i] === '"' || t[i] === "'") return streng();
    if (t[i] === '[' || t[i] === '{') {
      const stak = [];
      while (i < t.length) {
        const c = t[i];
        if (c === '"' || c === "'") { if (!streng()) return false; continue; }
        if (c === '[' || c === '{') { stak.push(c === '[' ? ']' : '}'); i++; if (c === '{' && stak.length === 1) inlineNoegle(); continue; }
        if (c === ',' && stak.length === 1 && stak[0] === '}') { i++; inlineNoegle(); continue; }
        if (c === ']' || c === '}') { if (stak.pop() !== c) return false; i++; if (!stak.length) return true; continue; }
        if (c === '#') { while (i < t.length && t[i] !== '\n') i++; continue; }
        i++;
      }
      return false;
    }
    // ellers kun true/false, tal og datoer/klokkeslaet - et noegent ord som `model = o3` er ugyldig TOML
    const start = i;
    while (i < t.length && t[i] !== '\n' && t[i] !== '\r' && t[i] !== '#') i++;
    return SKALAR.test(t.slice(start, i).trimEnd());
  };
  while (i < t.length) {
    if (linjeslut()) continue;   // tom linje eller kun en kommentar
    if (t[i] === '[') {
      const hoved = i;
      const liste = t[i + 1] === '[';
      i += liste ? 2 : 1;
      const sti = noegle();
      if (!sti) return null;
      ws();
      if (t[i] !== ']' || (liste && t[i + 1] !== ']')) return null;
      i += liste ? 2 : 1;
      if (!linjeslut()) return null;
      if (sti[0] === 'mcp_servers' && liste) return null;   // [[mcp_servers]] er ikke Codex' form
      if (sti[0] === 'mcp_servers' && sti[1] === SERVER_NAVN) {
        findes = true;
        if (sti.length === 2) fund.hoved = hoved;   // hvor vores tabels egen overskrift staar
        else fund.undertabel = true;
      }
      const navn = JSON.stringify(sti);
      if (liste) {
        // et nyt element i [[liste]]: dens under-tabeller maa staa igen
        for (const [k, s] of set) if (s.length > sti.length && sti.every((d, n) => s[n] === d)) set.delete(k);
      } else {
        if (set.has(navn)) return null;
        set.set(navn, sti);
      }
      tabel = sti;
      continue;
    }
    const n = noegle();
    if (!n) return null;
    ws();
    if (t[i] !== '=') return null;
    i++;
    ws();
    const fuld = [...tabel, ...n];
    iVores = fuld.length === 2 && fuld[0] === 'mcp_servers' && fuld[1] === SERVER_NAVN;
    if (!vaerdi() || !linjeslut()) return null;
    // mcp_servers = { ... } er lukket: en ny [mcp_servers.browser-mcp] efter den ville goere filen ugyldig
    if (fuld[0] === 'mcp_servers' && fuld.length === 1) return null;
    if (fuld[0] === 'mcp_servers' && fuld[1] === SERVER_NAVN) {
      findes = true;
      if (fuld.length === 3 && fuld[2] === 'tool_timeout_sec') fund.frist = true;
      if (fuld.length === 3 && fuld[2] === 'startup_timeout_sec') fund.startfrist = true;
    }
  }
  return findes ? 'findes' : 'tilfoej';
}

// Kun macOS har et fast sted for appen. Paa Windows er den en Microsoft Store-pakke (MSIX) uden en dokumenteret mappe; dér
// findes den gennem Codex-mappen, som OpenAI's Windows-side siger appen bruger (%USERPROFILE%\.codex).
function chatgptAppFindes() {
  return process.platform === 'darwin'
    && [join('/Applications', 'ChatGPT.app'), join(homedir(), 'Applications', 'ChatGPT.app')].some((a) => existsSync(a));
}

// Filens indhold og mode, eller hvorfor den ikke maa roeres. En fil, der ikke findes, giver foer = null.
function laesSikkert(fil) {
  try {
    const st = lstatSync(fil);
    if (!st.isFile()) return { hvorfor: `${fil} is not a plain file (a link or a folder), so it was left untouched.` };
    if (st.nlink > 1) return { hvorfor: `${fil} has other hard links, so it was left untouched.` };
    if (!(st.mode & 0o200)) return { hvorfor: `${fil} is read-only, so it was left untouched.` };
    return { foer: readFileSync(fil), mode: st.mode & 0o777 };
  } catch (err) {
    if (!err || err.code !== 'ENOENT') return { hvorfor: `${fil} could not be read, so it was left untouched.` };
    return { foer: null, mode: 0o600 };
  }
}

// Atomisk udskiftning af fil (foer = det, der blev laest). Svarer null, eller hvorfor filen ikke blev roert.
function skrivSikkert(mappe, fil, foer, ny, mode) {
  const aendret = `${fil} changed while it was being read, so it was left untouched.`;
  const tmp = join(mappe, `.config.toml.browser-mcp-${process.pid}.tmp`);
  // aaben, saa snart den midlertidige fil er oprettet: ogsaa en skrivning, der fejler halvvejs (fuld disk), ryddes op
  let aaben = false;
  const vaek = () => { if (aaben) try { unlinkSync(tmp); } catch {} };
  try {
    const fd = openSync(tmp, 'wx', mode);
    aaben = true;
    try {
      for (let n = 0; n < ny.length;) n += writeSync(fd, ny, n, ny.length - n);
      fsyncSync(fd);   // dataene ligger paa disken, foer navnet peger paa dem; ellers kan et nedbrud efterlade en tom config.toml
    } finally {
      closeSync(fd);
    }
    chmodSync(tmp, mode);   // openSync's mode er filtreret af umask
    // Laest igen lige foer udskiftningen: har appen eller brugeren aendret filen imens, er det deres udgave, der staar.
    const nu = existsSync(fil) ? readFileSync(fil) : null;
    if (nu === null ? foer !== null : (foer === null || !nu.equals(foer))) {
      vaek();
      return aendret;
    }
    if (foer === null) {
      linkSync(tmp, fil);   // fejler (EEXIST), hvis appen har oprettet filen siden genlaesningen; rename ville overskrive den
      vaek();
    } else {
      renameSync(tmp, fil);
    }
    // ogsaa mappens nye indgang paa disken; Windows kan ikke aabne en mappe, og dér springes det over
    try { const d = openSync(mappe, 'r'); try { fsyncSync(d); } finally { closeSync(d); } } catch {}
  } catch (err) {
    const kapl = aaben && err && err.code === 'EEXIST';
    vaek();
    return kapl ? aendret : `${fil} could not be written, so it was left untouched.`;
  }
  return null;
}

// De to ventetider i den post, `codex mcp add` lige har skrevet. Kun naar tabellen staar praecis saadan og kun én gang; ellers
// roeres filen ikke, og linjerne skrives ud.
function saetVentetider(fil) {
  const selv = (hvorfor) => {
    console.log(`⚠️  ${hvorfor}`);
    console.log(`   Add these two lines in the [mcp_servers.${SERVER_NAVN}] table in ${fil}:`);
    for (const linje of CODEX_TIDER.trimEnd().split('\n')) console.log(`     ${linje}`);
  };
  const { foer, mode, hvorfor } = laesSikkert(fil);
  if (hvorfor) return selv(hvorfor);
  let tekst = '';
  try { if (foer) tekst = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(foer); } catch {}
  const [hoved, ...resten] = CODEX_UDEN_TIDER.trimEnd().split('\n');
  const linjer = tekst.split('\n').map((l) => l.replace(/\r$/, ''));
  const i = linjer.indexOf(hoved);
  const naeste = linjer.slice(i + 1 + resten.length).find((l) => l.trim() && !l.trim().startsWith('#'));
  // linjen skal vaere den overskrift, parseren fandt, ikke en linje i en flerlinjet streng
  const fund = {};
  const plads = tekst.split('\n').slice(0, i).reduce((sum, l) => sum + l.length + 1, 0);
  if (codexTomlStatus(tekst, fund) !== 'findes' || fund.hoved !== plads || fund.undertabel || i < 0 || linjer.lastIndexOf(hoved) !== i
    || resten.some((l, n) => linjer[i + 1 + n] !== l) || (naeste !== undefined && !naeste.trimStart().startsWith('['))) {
    return selv(`The waiting times were not added: ${fil} does not hold the entry as codex mcp add writes it.`);
  }
  // tegnpositionen lige efter tabellens sidste linje, foer dens linjeskift
  const sidste = i + resten.length;
  const raa = tekst.split('\n');
  const crlf = tekst.includes('\r\n');
  const slut = raa.slice(0, sidste).reduce((sum, l) => sum + l.length + 1, 0) + linjer[sidste].length;
  const nl = crlf ? '\r\n' : '\n';
  const ny = tekst.slice(0, slut) + nl + CODEX_TIDER.trimEnd().replace(/\n/g, nl) + tekst.slice(slut);
  const fejl = skrivSikkert(dirname(fil), fil, foer, Buffer.from(ny, 'utf8'), mode);
  if (fejl) return selv(fejl);
  console.log(`   Set tool_timeout_sec and startup_timeout_sec in ${fil}`);
}

function registerWithChatGPTDesktop() {
  const fraVariabel = Boolean(process.env.CODEX_HOME);
  const mappe = process.env.CODEX_HOME || join(homedir(), '.codex');
  const fil = join(mappe, 'config.toml');
  const selv = (hvorfor) => {
    // Appens formular har to felter, «Command to launch» og «Arguments» (maalt 5/12 i Codex.app's mcp-settings); Codex deler
    // ikke kommandoen op, saa hele linjen i det foerste felt ville ikke starte noget.
    console.log(`⚠️  ${hvorfor}`);
    console.log('   Add it in the ChatGPT desktop app: Settings → MCP servers → Add server, STDIO,');
    console.log('   Command to launch: npx · Arguments: @agent360/browser-mcp@latest');
    console.log(`   Or put these lines in ${fil}:`);
    for (const linje of CODEX_TABEL.trimEnd().split('\n')) console.log(`     ${linje}`);
    return false;
  };
  let erMappe = false;
  try { erMappe = statSync(mappe).isDirectory(); } catch {}
  if (!erMappe) {
    if (fraVariabel) return selv(`CODEX_HOME points to ${mappe}, which is not a folder, so nothing was written.`);
    if (chatgptAppFindes()) return selv(`ChatGPT desktop app found, but ${mappe} does not exist, so nothing was written.`);
    return null;   // hverken appen eller Codex findes
  }
  const { foer, mode, hvorfor } = laesSikkert(fil);
  if (hvorfor) return selv(hvorfor);
  let tekst = '';
  try { if (foer) tekst = new TextDecoder('utf-8', { fatal: true }).decode(foer); } catch {
    return selv(`${fil} is not UTF-8 text, so it was left untouched.`);
  }
  const fund = {};
  const status = codexTomlStatus(tekst, fund);
  if (status === null) return selv(`${fil} could not be read safely, so it was left untouched.`);
  const hvem = fraVariabel ? 'Codex' : 'the ChatGPT desktop app and Codex';
  if (status === 'findes') {
    meldFindes(fil, fund);
    return true;
  }
  const nl = tekst.includes('\r\n') ? '\r\n' : '\n';
  const tillaeg = (tekst && !tekst.endsWith('\n') ? nl : '') + (tekst.trim() ? nl : '') + CODEX_TABEL.replace(/\n/g, nl);
  const ny = Buffer.concat([foer || Buffer.alloc(0), Buffer.from(tillaeg, 'utf8')]);
  const fejl = skrivSikkert(mappe, fil, foer, ny, mode);
  if (fejl) return selv(fejl);
  console.log(`✅ Registered with ${hvem} (${fil})`);
  return true;
}

function install({ skipExtension = false } = {}) {
  const home = homedir();
  const extensionDir = join(home, '.browser-mcp', 'extension');
  const sourceExtension = join(pkgRoot, 'extension');

  console.log('\n🔧 Browser MCP by Agent360\n');
  console.log('Browser MCP is two halves and needs both: a Chrome extension, and this MCP');
  console.log('server registered with your AI client.\n');

  // 1. Extension files (skipped when the user already has it from the Chrome Web Store)
  if (skipExtension) {
    console.log('⏭  Skipping extension files (--skip-extension)');
  } else {
    if (!existsSync(sourceExtension)) {
      console.error('❌ Extension files not found in package. Please report this issue.');
      process.exit(1);
    }
    mkdirSync(extensionDir, { recursive: true });
    cpSync(sourceExtension, extensionDir, { recursive: true });
    console.log(`✅ Extension files copied to ${extensionDir}`);
  }

  // 2. Register the server with every client that is installed
  registerWithClaudeCode();
  // `codex mcp add` skriver i den fil, ChatGPT-desktopappen ogsaa laeser. Kun uden `codex` paa PATH skriver vi den selv; en codex,
  // der findes men fejler, er Codex' egen sag og faar sin egen besked.
  if (registerWithCodex() === null) registerWithChatGPTDesktop();
  registerWithVSCode();
  registerWithCursor();
  registerWithClaudeDesktop();

  // 3. Print next steps - only the ones that still apply
  if (skipExtension) {
    console.log(`
📋 Last step:
  1. Make sure the Agent360 Browser MCP extension is enabled at chrome://extensions
  2. Restart your AI client so it picks up the server
  3. Ask your agent to use the browser once - a green badge appears on the extension icon the first
     time it is actually used, not on restart. Grey before that is normal. The two pair by
     themselves; if your agent gives you a code, paste it and press Pair.`);
  } else {
    // The store is the way: one click, and Chrome updates it by itself. The copy on disk is the second way, for when the store
    // lags behind this package. This command cannot see the store's version (a lookup would be a network call at install time),
    // so it names the extension version this package carries and lets the user compare it with the store page.
    let packageExtension = '';
    try { packageExtension = JSON.parse(readFileSync(join(sourceExtension, 'manifest.json'), 'utf8')).version || ''; } catch {}
    console.log(`
📋 Add the extension to Chrome (one time only). Pick ONE of the two:

  A. Chrome Web Store - one click, and Chrome updates it by itself:
     https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl
     Click "Add to Chrome".

  B. If the store version is older than this package${packageExtension ? ` (extension ${packageExtension}; the store page
     shows its version)` : ''}, load the copy that was just put on disk:
     1. Go to chrome://extensions (type it in the address bar)
     2. Enable "Developer mode" (toggle in top right corner)
     3. Click "Load unpacked" button (top left)
     4. Navigate to and select this folder:
        ${extensionDir}

  Do not add both: two copies of the extension make tabs and sessions behave randomly.
  Already have the store version? Next time, add --skip-extension to leave the copy on disk out.

  Then, with either one:
  1. To keep the extension's icon in the toolbar, open Chrome's Extensions menu (the puzzle-piece
     button next to the address bar) and pin "Agent360 Browser MCP"
  2. Restart your AI client - the browser tools are now available
  3. The extension and the server pair by themselves. If your agent gives you a one-time code,
     click the extension's icon, paste it within 10 minutes, press Pair, then ask again`);
  }

  console.log(`
🔄 Auto-updates:
   - MCP server: requests the latest npm release at startup with npx @latest.
   - Chrome Web Store extension: Google must approve the version, then Chrome
     decides when to download it. A running version 1.34 or newer activates a
     downloaded update when idle; unfinished commands can postpone activation.
     Older installed versions must first reach 1.34. A reload or Chrome restart
     can activate an already downloaded update, but cannot speed up store review.
   - Unpacked extension in ~/.browser-mcp/extension/: a newer npm package refreshes
     the files at server startup and requests a reload on a usable connection.
     Chrome must be loading that folder. For a manual zip or another folder, put
     new files in the loaded folder, then reload on chrome://extensions.
   - Update conditions: https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated

💡 Help shape Browser MCP:
   - Public wishlist:  https://github.com/agent360dev/browser-mcp/blob/main/WISHLIST.md
   - Use-case gallery: https://github.com/agent360dev/browser-mcp/blob/main/USE_CASES.md
   - Got an idea, bug, or cool thing you built? Just ask Claude - it can draft + submit for you.

📖 Docs: https://browsermcp.dev
`);
}

// Tal, ikke tekst: en ren tekstsammenligning ville sige at 1.9.0 er nyere end 1.10.0.
function cmpSemver(a, b) {
  const pa = String(a || '0.0.0').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function autoUpdateExtension() {
  if (process.env.BROWSER_MCP_REMOTE_SESSION) return;   // 7.3: en Remote-session aendrer aldrig filerne paa disken
  const home = homedir();
  const extensionDir = join(home, '.browser-mcp', 'extension');
  const sourceExtension = join(pkgRoot, 'extension');

  if (!existsSync(extensionDir) || !existsSync(sourceExtension)) return;

  try {
    // Compare manifest versions
    const installedManifest = join(extensionDir, 'manifest.json');
    const sourceManifest = join(sourceExtension, 'manifest.json');
    if (!existsSync(installedManifest)) return;

    const installed = JSON.parse(readFileSync(installedManifest, 'utf8'));
    const source = JSON.parse(readFileSync(sourceManifest, 'utf8'));

    // MAALT 21/8: her stod `if (installed.version !== source.version)`. Den kopierede
    // naar versionerne var FORSKELLIGE - ikke naar pakkens var NYERE. En installation
    // paa 1.27.1 blev derfor overskrevet af npm-pakkens 1.25.0, og linjen nedenfor
    // meldte det som "auto-updated: 1.27.1 → 1.25.0". Det skete ved hver eneste
    // serveropstart, saa en lokal nyere udgave kunne ikke blive liggende. Det er
    // ogsaa forklaringen paa at ~/.browser-mcp/extension stod paa juli-kode i ugevis.
    if (cmpSemver(source.version, installed.version) > 0) {
      cpSync(sourceExtension, extensionDir, { recursive: true });
      process.stderr.write(`[MCP] Extension files copied: ${installed.version} → ${source.version}\n`);
      process.stderr.write('[MCP] Reload will be requested on a usable connection; Chrome must load ~/.browser-mcp/extension for the new files to take effect\n');
      // Signal to index.js that extension needs reload
      process.env.BROWSER_MCP_EXTENSION_UPDATED = '1';
    } else if (installed.version !== source.version) {
      // Den lokale er nyere end pakkens - typisk under udvikling. Sig det, men roer den ikke.
      process.stderr.write(`[MCP] Extension paa disken (${installed.version}) er nyere end pakkens (${source.version}) - lader den vaere\n`);
    }
  } catch {}
}
