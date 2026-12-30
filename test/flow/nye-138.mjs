#!/usr/bin/env node
/**
 * De sidste brugerforløb til 1.38 (skrevet 29/12-2026). Kopieres til <repo>/test/flow/nye-138.mjs og startes med
 *   node scripts/flow-isoleret.mjs --koer test/flow/nye-138.mjs <sag>
 * Sager: popup (4.5, 7.6, 7.10) · spoerg (5.4b) · vokser (8.1) · gammel og aeldre (8.3; BMCP_UDVIDELSE_KILDE = udvidelsen fra 1.35.1 og 1.34.0) · noegle (2.5k, 9.5; kun Mac hos GitHub)
 *        felter (10.9) · forsegl (2.5k og brugerens vej i 9.5 med lagerets erstatning for nøgleringen; alle maskiner)
 * Uden browser: node test/flow/nye-138.mjs sag (7.6, 9.1, 9.2) · start (9.3; kun Mac hos GitHub, hvor ingen Chrome kører)
 * Hver sag ender med «NYE-138 <sag>: x af y staar» og exit 0 kun, når alle y er målt og grønne.
 */
import { createServer } from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, lavChromeSele, startMcpServer } from './parring-chrome.mjs';
import { GAMMEL_ADVARSEL } from './svar.mjs';

const ROD = dirname(dirname(dirname(fileURLToPath(import.meta.url)))), SAG = process.argv[2], INDEX = join(ROD, 'mcp-server', 'index.js');
const ANTAL = { popup: 12, spoerg: 5, vokser: 5, gammel: 4, aeldre: 4, noegle: 8, sag: 11, start: 4, felter: 6, forsegl: 8 }[SAG];
if (!ANTAL) { console.error('ukendt sag'); process.exit(2); }
const WebSocket = createRequire(INDEX)('ws'), vent = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = 0, maalt = 0; const slut = [];
const tjek = (navn, god, vis = '') => { maalt++; if (god) ok++; console.log(`${god ? 'OK  ' : 'FEJL'} ${navn}${vis ? ' · ' + String(vis).replace(/\s+/g, ' ').slice(0, 260) : ''}`); };
const indtil = async (fn, ms, trin = 300) => { for (const f = Date.now() + ms; Date.now() < f; await vent(trin)) { const v = await fn().catch(() => null); if (v) return v; } return null; };
const server = (env = {}) => { const s = startMcpServer({ index: INDEX, cwd: ROD, env: { ...process.env, ...env } }); slut.push(() => s.stop()); return s; };
const EXT = process.env.BROWSER_MCP_EXTENSION_ID, CDP = Number(process.env.FLOW_CDP_PORT);
const sele = CDP && EXT ? lavChromeSele({ cdpPort: CDP, udvidelsesId: EXT, WebSocket }) : null;
if (!sele && !['sag', 'start'].includes(SAG)) { console.error('kør sagen gennem scripts/flow-isoleret.mjs --koer'); process.exit(2); }
async function side(html) {
  const w = createServer((q, s) => { s.setHeader('content-type', 'text/html; charset=utf-8'); s.end('<!doctype html><meta charset="utf-8"><title>nye-138</title>' + html); });
  await new Promise((r) => w.listen(0, '127.0.0.1', r)); slut.push(() => w.close()); return `http://127.0.0.1:${w.address().port}/`;
}
async function aabnFane(s, url) {
  const r = await s.kald('browser_navigate', { url, new_tab: true }); if (!Number.isInteger(r.data?.tab_id)) throw new Error('navigate: ' + r.tekst.slice(0, 200));
  await s.kald('browser_switch_tab', { tab_id: r.data.tab_id }); return r.data.tab_id;
}
const maal = async (url) => { const t = await indtil(async () => (await sele.maal()).find((x) => x.type === 'page' && x.url.startsWith(url)), 10000); return CdpSession.aabn(WebSocket, t.webSocketDebuggerUrl); };
/** Klikker som et menneske på en knap i siden, også i et lukket skyggetræ, som kortene ligger i. */
async function klikKnap(c, ord) {
  const flad = (n, ud = []) => { ud.push(n); for (const b of [...(n.children || []), ...(n.shadowRoots || []), ...(n.contentDocument ? [n.contentDocument] : [])]) flad(b, ud); return ud; };
  const tekst = (n) => (n.nodeValue || '') + (n.children || []).map(tekst).join('');
  const k = await indtil(async () => flad((await c.send('DOM.getDocument', { depth: -1, pierce: true })).root).find((n) => n.nodeName === 'BUTTON' && tekst(n).includes(ord)), 15000);
  if (!k) return false;
  const q = (await c.send('DOM.getBoxModel', { backendNodeId: k.backendNodeId })).model.content, p = { x: (q[0] + q[4]) / 2, y: (q[1] + q[5]) / 2, button: 'left', clickCount: 1 };
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }); await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p }); await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p }); return true;
}
const syn = (p, id) => p.evaluer(`(()=>{const e=document.getElementById(${JSON.stringify(id)});if(!e)return null;const r=e.getBoundingClientRect();return JSON.stringify({set:r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden',href:e.href||'',tekst:e.innerText.trim(),y:Math.round(r.y),x:Math.round(r.x)})})()`).then((t) => JSON.parse(t));

/** Prøven kører med et tomt HOME, og et HOME uden nøglering får `security` til at vente på et vindue. Her får den sin egen, som en rigtig Mac-konto har.
 * Den må ikke hedde «login»: på macOS 26.7 afviste systemet den nøglering, det selv lige havde lavet med det navn (exit 51). Om den virker, afgøres af et punkt, der skrives og læses igen. */
function egenNoeglering(security = '/usr/bin/security') {
  const hjem = process.env.HOME || '', stop = (t) => { console.error(`egen nøglering: ${t}`); process.exit(2); };
  if (!hjem || hjem === userInfo().homedir) stop('HOME er brugerens eget');
  mkdirSync(join(hjem, 'Library', 'Keychains'), { recursive: true }); mkdirSync(join(hjem, 'Library', 'Preferences'), { recursive: true });
  const koer = (...a) => spawnSync(security, a, { encoding: 'utf8', timeout: 20000 });
  for (const [navn, laasOp] of [['proeve', true], ['proeve-uden-oplaasning', false]]) {   // en ny nøglering er åben fra start, så anden vej springer oplåsningen over
    const fil = join(hjem, 'Library', 'Keychains', navn + '.keychain-db'), P = ['-s', 'nye138-klar', '-a', 'proeve'], fejl = [];
    for (const a of [['create-keychain', '-p', 'proeve', fil], ...(laasOp ? [['unlock-keychain', '-p', 'proeve', fil]] : []), ['set-keychain-settings', fil], ['list-keychains', '-s', fil], ['default-keychain', '-s', fil],
      ['add-generic-password', ...P, '-w', 'virker']]) { const r = koer(...a); if (r.status !== 0) { fejl.push(`${a[0]}: exit ${r.status} ${String(r.stderr).trim()}`); break; } }
    const std = koer('default-keychain'), laest = fejl.length ? null : koer('find-generic-password', ...P, '-w');
    if (!fejl.length && String(std.stdout).includes(fil) && laest.status === 0 && laest.stdout.trim() === 'virker') { console.log(`egen nøglering: klar (${navn})`); return; }
    console.error(`egen nøglering: ${navn} virker ikke · ${fejl.join(' · ') || `standard ${std.stdout}${std.stderr} · læst exit ${laest.status} ${laest.stderr}`}`);
  }
  stop('ingen af de to veje virker');
}
const SAGER = {
  async popup() {
    const s = server(), url = await side('<h1>popup</h1>'); await aabnFane(s, url);
    const titel = await indtil(() => sele.medTjenesten((w) => w.evaluer(`chrome.tabGroups.query({}).then(g=>g.map(x=>x.title).join(' | '))`)), 15000);
    tjek('4.5: fanegruppen bærer programmets navn, ikke et fremmed navn', /flow|agent/i.test(titel || '') && !/^claude/i.test(titel || ''), titel);
    let p = await sele.aabnPopup(); await vent(800);
    const stjerne = await syn(p, 'starLink'), bedoem = await syn(p, 'rateLink'), kort0 = await syn(p, 'kortStjerne');
    tjek('4.5: stjernelinjen ses, når agenten er forbundet', stjerne.set && stjerne.href.startsWith('https://github.com/agent360dev/browser-mcp'), stjerne.href);
    tjek('7.10: «Rate it» ses', bedoem.set && bedoem.tekst === 'Rate it', bedoem.tekst);
    tjek('7.10: den peger på butikkens bedømmelser', /^https:\/\/chromewebstore\.google\.com\/detail\/jdehgalffmffhfhmmhaokfbfnafnmgcl\/reviews$/.test(bedoem.href), bedoem.href);
    tjek('7.10: den står ved stjernen', Math.abs(bedoem.y - stjerne.y) <= 40, `${bedoem.y - stjerne.y} px`);
    tjek('4.5: stjernekortet vises ikke efter få kald', !kort0.set);
    const nyt = JSON.parse(await p.evaluer(`JSON.stringify([...document.querySelectorAll('#fod a')].map(a=>({t:a.innerText,h:a.href,s:a.getBoundingClientRect().height>0})))`)).find((a) => a.t === "See what's new");
    tjek('7.6 (2): «See what\'s new» ses og går til udgivelserne', nyt?.s && nyt.h === 'https://github.com/agent360dev/browser-mcp/releases', nyt?.h);
    await sele.lukPopup(p); let kald = 0;
    for (; kald < 27; kald++) if ((await s.kald('browser_get_page_content', {})).isError) break;
    tjek('4.5: 27 ægte kald lykkes', kald === 27, kald);
    p = await sele.aabnPopup(); await vent(800);
    const kort1 = await syn(p, 'kortStjerne'); tjek('4.5: stjernekortet vises efter 25 kald', kort1.set, kort1.tekst);
    tjek('4.5: højst ét kort ad gangen', await p.evaluer(`[...document.querySelectorAll('.stoetter-card')].filter(e=>e.getBoundingClientRect().height>0).length`) === 1);
    if (kort1.set) await sele.klik(p, '#stjerneNu'); await vent(500); tjek('4.5: «Not now» lukker kortet', !(await syn(p, 'kortStjerne')).set);
    await sele.lukPopup(p); p = await sele.aabnPopup(); await vent(800); tjek('4.5: det kommer ikke igen med det samme', !(await syn(p, 'kortStjerne')).set); await sele.lukPopup(p);
  },
  async spoerg() {
    const t0 = Date.now(), s = server(), url = await side('<h1>2FA</h1>'); await aabnFane(s, url);
    tjek('5.4b: første start og første kald holder inden for 60 sekunder', Date.now() - t0 < 60000, `${Date.now() - t0} ms`);
    const c = await maal(url), t = Date.now(), svar = s.kald('browser_ask_user', { message: 'Type the code, then press Done.' }, 175000);
    await vent(75000); tjek('5.4b: mennesket er 75 sekunder om det (længere end Codex\' standard på 60)', true, `${Date.now() - t} ms`);
    tjek('5.4b: kortet står der stadig og kan trykkes', await klikKnap(c, 'Done'));
    const r = await svar.catch((e) => ({ tekst: e.message, isError: true }));
    tjek('5.4b: svaret når agenten', !r.isError && /done/i.test(r.tekst), r.tekst); c.luk();
    const codex = ['docs/docs/install-codex/index.html', 'docs/install-codex/index.html'].map((f) => join(ROD, f)).find(existsSync), k = readFileSync(join(ROD, 'llms-install.md'), 'utf8') + (codex ? readFileSync(codex, 'utf8') : '');
    tjek('5.4b: vejledningen giver Codex tid nok', codex && (k.match(/tool_timeout_sec = 180/g) || []).length >= 2 && (k.match(/startup_timeout_sec = 60/g) || []).length >= 2);
  },
  async vokser() {
    const s = server(), rolig = await aabnFane(s, await side('<h1>rolig</h1>'));
    const url = await side('<h1>vokser</h1><script>const a=[];let n=0;setInterval(()=>{if(n>=2300)return;const b=new Array(6.5e6);for(let i=0;i<b.length;i++)b[i]=i+0.5;a.push(b);n+=52},150)</script>');
    const id = await aabnFane(s, url); await s.kald('browser_list_tabs');
    let brugt = 0; const vaek = await indtil(async () => { const t = (await sele.maal()).find((x) => x.type === 'page' && x.url.startsWith(url)); if (!t) return true;
      const c = await CdpSession.aabn(WebSocket, t.webSocketDebuggerUrl); brugt = Math.max(brugt, await c.evaluer('performance.memory.usedJSHeapSize').catch(() => 0)); c.luk(); return false; }, 240000, 3000);
    tjek('8.1: siden voksede over 2 GB', brugt > 2 * 1024 ** 3, `${(brugt / 1024 ** 3).toFixed(2)} GB`); tjek('8.1: fanen er lukket', vaek);
    const r = await s.kald('browser_list_tabs'); tjek('8.1: agenten får at vide, hvilken fane og hvorfor', r.tekst.includes('Browser MCP closed') && r.tekst.includes(String(id)), r.tekst.slice(-300));
    tjek('8.1: den rolige fane er urørt', r.tekst.includes(String(rolig)) && (await s.kald('browser_switch_tab', { tab_id: rolig })).data?.id === rolig);
    tjek('8.1: beskeden kommer kun én gang', !(await s.kald('browser_list_tabs')).tekst.includes('Browser MCP closed'));
  },
  async gammel() {   // 1.35.1, den butikken har i dag: den parrer selv, så serveren siger intet om alder, før et værktøj mangler
    const v = await sele.medTjenesten((w) => w.evaluer('chrome.runtime.getManifest().version')); tjek('8.3: udvidelsen er den, butikken har i dag', v === '1.35.1', v);
    const s = server(), r = await s.kald('browser_list_tabs'); tjek('8.3: kaldet virkede', !r.isError && Array.isArray(r.data?.tabs), r.tekst); tjek('8.3: og uden en besked om alder', !r.tekst.includes(GAMMEL_ADVARSEL));
    await aabnFane(s, await side('<h1>gammel</h1><button>Tryk</button>')); const k = await s.kald('browser_snapshot'); tjek('8.3: et værktøj, den ikke har, svarer hvorfor og hvordan', /exists in this server, but not in your Chrome extension/.test(k.tekst) && /activates? (a downloaded|an already downloaded) update/.test(k.tekst), k.tekst);
  },
  async aeldre() {   // 1.34.0, fra før parringen: hvert svar bærer beskeden
    const v = await sele.medTjenesten((w) => w.evaluer('chrome.runtime.getManifest().version')); tjek('8.3: udvidelsen er fra før parringen', v === '1.34.0', v);
    const s = server(), r = await s.kald('browser_list_tabs'); let d = null; try { d = JSON.parse(r.tekst.slice(0, r.tekst.lastIndexOf('}') + 1)); } catch { /* svaret er ikke JSON plus beskeden */ }
    tjek('8.3: kaldet virkede', !r.isError && Array.isArray(d?.tabs), r.tekst);   // beskeden står efter JSON'en, så hele teksten kan ikke læses som JSON
    tjek('8.3: beskeden siger, at det ikke er en fejl', r.tekst.includes(GAMMEL_ADVARSEL) && r.tekst.includes('This call worked'), r.tekst); tjek('8.3: den gamle ordlyd er væk', !/cannot pair/i.test(r.tekst));
  },
  forsegl() { return SAGER.noegle(false); },
  async noegle(aegte = true) {
    if (aegte) if (process.platform !== 'darwin' || !process.env.GITHUB_ACTIONS) { console.error('kun på GitHubs engangs-Mac: sagen skriver i nøgleringen'); process.exit(2); }
    if (aegte) egenNoeglering();
    const vaerdi = 'proeve-' + 'Zq7x'.repeat(6), konto = 'nye138-' + process.pid, arb = mkdtempSync(join(tmpdir(), 'nye138-')), tilstand = join(arb, 'tilstand.json'),
      s = server(aegte ? {} : { NODE_OPTIONS: '--import=' + new URL('../hjaelp/noeglering-attrap-forlaesning.mjs', import.meta.url).href, SV_ATTRAP_STATE: tilstand, SV_ATTRAP_LOG: join(arb, 'log.txt') }), url = await side(`<h1>noegle</h1><code id="k">${vaerdi}</code>`); await aabnFane(s, url);
    const rammer = []; const bro = (await sele.maal()).find((x) => x.url.startsWith(`chrome-extension://${EXT}/offscreen`)), b = await CdpSession.aabn(WebSocket, bro.webSocketDebuggerUrl);
    b.ws.on('message', (m) => { const r = JSON.parse(m); if (/webSocketFrame/.test(r.method || '')) rammer.push(r.params.response?.payloadData || ''); }); await b.send('Network.enable');
    const svar = s.kald('browser_secret_to_keychain', { selector: '#k', service: 'NYE138', account: konto }, 130000);
    await indtil(() => sele.medTjenesten((w) => w.evaluer(`chrome.action.getBadgeText({}).then(t=>t==='KEY')`)), 20000);
    const p = await sele.aabnPopup(); const kort = await indtil(async () => { const k = await syn(p, 'secretKeyView'); return k?.set ? k : null; }, 15000);
    tjek('9.5: kortet viser kun begyndelse og slutning', kort && !kort.tekst.includes(vaerdi) && kort.tekst.length > 4, kort?.tekst);
    await indtil(() => p.evaluer(`!document.getElementById('secretSave').disabled`), 10000); await vent(1500); await sele.klik(p, '#secretSave');
    const r = await svar.catch((e) => ({ tekst: e.message, isError: true })); tjek('9.5: agenten får «saved»', r.data?.saved === true, r.tekst); tjek('9.5: værdien står ikke i svaret', !r.tekst.includes(vaerdi));
    const hent = !aegte ? { status: existsSync(tilstand) && readFileSync(tilstand, 'utf8').toLowerCase().includes(Buffer.from(vaerdi).toString('hex')) ? 0 : 1, stdout: vaerdi } : spawnSync('/usr/bin/security', ['find-generic-password', '-s', String(r.data?.keychain_service), '-a', String(r.data?.keychain_account), '-w'], { encoding: 'utf8', timeout: 20000 });
    tjek('9.5: nøgleringen har netop den værdi', hent.status === 0 && hent.stdout.trim() === vaerdi, `exit ${hent.status}`);
    if (process.env.NYE_PLANTET === 'ramme') rammer.push(`{"value":"${vaerdi}"}`);
    tjek('2.5k: forbindelsens beskeder er set', rammer.length >= 2, rammer.length);
    tjek('2.5k: værdien er aldrig sendt i klar tekst eller base64', rammer.length && !rammer.some((x) => x.includes(vaerdi) || x.includes(Buffer.from(vaerdi).toString('base64').slice(0, 30))));
    tjek('2.5k: serverens log har den ikke', !s.log.includes(vaerdi)); const l = await s.kald('browser_get_page_content'); tjek('9.5: fanen er låst for læsning bagefter', !l.tekst.includes(vaerdi), l.tekst); b.luk();
  },
  async sag() {
    const hjem = mkdtempSync(join(tmpdir(), 'nye138-')), env = { HOME: hjem, USERPROFILE: hjem, BROWSER_MCP_BASE_PORT: '19930', BROWSER_MCP_MAX_PORT: '19934', BROWSER_MCP_EXTENSION_ID: '' };
    const s = server(env), M = 'maerkeordet';   // uden tal: serveren skjuler seks cifre i træk som en mulig kode
    for (const [kind, form, felt] of [['wish', 'wish.yml', 'what'], ['missing', 'bug.yml', 'actual'], ['use_case', 'use-case.yml', 'how']]) {
      const r = await s.kald('browser_provide_feedback', { what_happened: `${M} the page has a canvas I cannot read`, kind, tool: 'browser_click' }), m = r.tekst.match(/"submit_url":\s*("(?:[^"\\]|\\.)*")/), u = m ? new URL(JSON.parse(m[1])) : null;
      const id = [...readFileSync(join(ROD, '.github/ISSUE_TEMPLATE', form), 'utf8').matchAll(/^\s+id:\s*(\S+)/gm)].map((x) => x[1]), brugt = u ? [...u.searchParams.keys()].filter((k) => !['template', 'title'].includes(k)) : [];
      tjek(`9.1: ${kind} går til formularen ${form}`, u?.origin === 'https://github.com' && u.pathname === '/agent360dev/browser-mcp/issues/new' && u.searchParams.get('template') === form, u?.searchParams.get('template'));
      tjek(`9.1: ${kind}: teksten ligger i formularens eget felt, og alle felter findes`, brugt.length && brugt.every((k) => id.includes(k)) && [...u.searchParams].some(([k, v]) => id.includes(k) && v.includes(M)), brugt.join(','));
    }
    const RAAD = 'on the store page choose Remove from Chrome, then Add to Chrome, and wait 20 seconds', r = await indtil(async () => { const x = await s.kald('browser_list_tabs', {}, 90000); return x.tekst.includes(RAAD) ? x : null; }, 170000, 2000);
    tjek('9.2: uden udvidelse får agenten vejen, der virkede', r?.isError, r?.tekst.slice(-260)); tjek('9.2: svaret påstår ingen årsag', r && !/because Chrome (removed|disabled)|was uninstalled/i.test(r.tekst));
    const d = readdirSync(join(ROD, 'docs'), { recursive: true }).filter((f) => /troubleshooting.*index\.html$/.test(f)).map((f) => readFileSync(join(ROD, 'docs', f), 'utf8').replace(/<[^>]+>/g, '')); tjek('9.2: samme råd på fejlfindingssiden', d.some((t) => t.includes('Remove from Chrome') && t.includes('Add to Chrome')));
    const kmd = readFileSync(join(ROD, 'docs/welcome/index.html'), 'utf8').match(/<pre[^>]*>npx @agent360\/browser-mcp (install --skip-extension)<\/pre>/); let k = -1, ud = '';
    if (kmd) { const x = spawnSync(process.execPath, [join(ROD, 'mcp-server', 'bin/cli.js'), ...kmd[1].split(' ')], { env: { ...process.env, ...env, PATH: dirname(process.execPath) + ':/usr/bin:/bin' }, encoding: 'utf8', timeout: 60000, input: '' }); k = x.status; ud = x.stdout + x.stderr; }
    tjek('7.6 (3): velkomstsidens kommando kører til ende på en tom maskine', k === 0, `exit ${k} · ${ud.slice(-200)}`);
    const dk = readFileSync(join(ROD, 'Dockerfile'), 'utf8').split('\n').filter((l) => l.startsWith('#')).join('\n'), adv = readFileSync(INDEX, 'utf8');
    tjek('7.6 (1, 5): Dockerfile er på engelsk, og advarslen siger, hvornår Chrome tager opdateringen', !/[æøå]|\b(ikke|skal|bliver|vaerktoej)\b/i.test(dk) && /Chrome activates a store update when it restarts/.test(adv));
  },
  async felter() {
    const s = server(), url = await side('<h1>felter</h1><button id="b" onclick="window.n=(window.n||0)+1">Tryk</button><input id="i">'); await aabnFane(s, url); const c = await maal(url), n = () => c.evaluer('window.n||0');
    const saml = (...steps) => s.kald('browser_batch', { steps: [{ tool: 'browser_click', args: { selector: '#b' } }, ...steps] });
    let r = await saml({ tool: 'browser_click', args: { selector: '#b', seletcor: '#x' } }); tjek('10.9: et stavet forkert felt i trin 2 afvises og nævnes', /seletcor/.test(r.tekst) && !/"ok":\s*true/.test(r.tekst), r.tekst); tjek('10.9: heller ikke trin 1 blev udført', await n() === 0);
    r = await saml({ tool: 'browser_switch_tab', args: { tab_id: 5.5 } }); tjek('10.9: en forkert type afvises og nævnes', /tab_id/.test(r.tekst) && !/"ok":\s*true/.test(r.tekst), r.tekst); tjek('10.9: heller ikke da blev der klikket', await n() === 0);
    r = await saml({ tool: 'browser_fill', args: { selector: '#i', value: 'hej' } }); tjek('10.9: det rigtige kald virker bagefter', !r.isError && await n() === 1, r.tekst); tjek('10.9: og andet trin blev udført', (await c.evaluer('document.getElementById("i").value')) === 'hej'); c.luk();
  },
  async start() {
    if (process.platform !== 'darwin' || !process.env.GITHUB_ACTIONS) { console.error('kun på GitHubs engangs-Mac'); process.exit(2); }
    const chrome = () => execFileSync('/bin/ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' }).split('\n').filter((l) => /\/Google Chrome$/.test(l)).map((l) => l.trim().split(' ')[0]);
    const env = { BROWSER_MCP_BASE_PORT: '19940', BROWSER_MCP_MAX_PORT: '19944', BROWSER_MCP_EXTENSION_ID: '' }; tjek('9.3: Chrome kører ikke fra start', chrome().length === 0);
    const uden = server(env); await uden.kald('browser_list_tabs', {}, 90000).catch(() => null); tjek('9.3: uden valget åbnes intet', chrome().length === 0); await uden.stop();
    const med = server({ ...env, BROWSER_MCP_START_CHROME: '1' }); med.kald('browser_list_tabs', {}, 90000).catch(() => null); const pid = await indtil(async () => (chrome().length ? chrome() : null), 60000); tjek('9.3: med valget starter Chrome', pid?.length === 1, pid);
    await med.kald('browser_list_tabs', {}, 90000).catch(() => null); tjek('9.3: kører Chrome, startes der ikke en til', JSON.stringify(chrome()) === JSON.stringify(pid), chrome());
    if (pid) try { process.kill(Number(pid[0]), 'SIGTERM'); } catch { /* væk */ }
  },
};
let k = 1;
try { await SAGER[SAG](); k = ok === ANTAL && maalt === ANTAL ? 0 : 1; } catch (e) { console.log('FEJL afbrudt: ' + e.message); }
console.log(`NYE-138 ${SAG}: ${ok} af ${ANTAL} staar`);
for (const f of slut.reverse()) await Promise.race([Promise.resolve().then(f).catch(() => {}), vent(6000)]);
process.exit(k);
