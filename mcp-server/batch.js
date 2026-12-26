/**
 * browser_batch (1.35) - ren logik: validering foer noget koerer, stopregler, loeb og svar.
 *
 * Ligger i sit eget modul UDEN sideeffekter (som vagt.js), saa alt det, der afgoer HVAD der maa koere og HVORNAAR det stopper,
 * kan proeves uden en server og en udvidelse. index.js ejer det, der kraever serveren: banen, banelaasen, forbindelsen og selve
 * kaldet af kaldVaerktoej. Designet: ~/.claude/plans/browsermcp-133/DESIGN-BATCH-VAERKTOEJ.md, afsnit 2 og 6 (6 vinder).
 *
 * Hovedreglen: et trin faar kun lov at staa foer et andet, hvis svaret er POSITIVT bevist. Alt andet - en fejl, et svar der ikke
 * kan laeses, en usikker handling - stopper batchen, og resten meldes «not run». Alle tekster, agenten kan se, er engelske.
 */
import { TOOLS } from './tools.js';

export const MAKS_TRIN = 25;
export const BUDGET_STANDARD_MS = 50000;
export const BUDGET_MIN_MS = 1000;
export const BUDGET_MAX_MS = 240000;
export const MAKS_SKAERMBILLEDER = 2;
export const LAES_TEGN = 10000;      // pr. laesetrin
export const SVAR_TEGN = 80000;      // hele svaret

// Hvad der ikke maa staa i en batch, og hvorfor (§2.5 + §6.8). browser_handle_dialog med wait:true afvises separat.
export const UDELUKKEDE = {
  browser_ask_user: 'a person has to answer it, and the answer must reach you before you choose the next step',
  browser_solve_captcha: 'it needs your decision after every action, and a person may have to take over',
  browser_batch: 'a batch cannot contain a batch',
  browser_provide_feedback: 'it is an answer to you, not a step in a task',
  browser_about: 'it is an answer to you, not a step in a task',
  browser_partition: 'a new lane in the middle of a batch would make "all steps on the same lane" untrue (pass partition at the top level of browser_batch)',
  browser_extract_token: 'it hands the work back to you with instructions instead of a result a later step can build on',
  browser_recording: 'it starts something that outlives the batch: start it before browser_batch and stop it after',
  browser_fill_secret: 'a person has to type the value, and the answer must reach you before you choose the next step',
  browser_secret_to_keychain: 'a person has to approve the card, and the answer must reach you before you choose the next step',
};

// Trin, der kun LAESER: efter et usikkert svar (maybe_landed) maa kun de koere (§6.5). Ligger her som en eksplicit liste, ikke som
// en regel om «ser harmloes ud»: execute_script, fetch, extract_list (hjul-scroll) og alle handlinger er med vilje IKKE med.
const LAESENDE = new Set([
  'browser_wait', 'browser_get_page_content', 'browser_screenshot', 'browser_list_tabs', 'browser_console_logs',
  'browser_list_frames', 'browser_get_cookies', 'browser_get_local_storage', 'browser_wait_for_network', 'browser_snapshot',
]);
export function erLaesende(tool, args) {
  return LAESENDE.has(tool) || (tool === 'browser_network' && args?.action === 'read');
}

// Trin, hvis svar-tekst staar under deres linje (resten viser kun linjen og de faa felter fra hvidlisten).
const VISES = new Set([
  'browser_get_page_content', 'browser_extract_list', 'browser_execute_script', 'browser_select_frame', 'browser_list_tabs',
  'browser_list_frames', 'browser_get_cookies', 'browser_get_local_storage', 'browser_console_logs', 'browser_fetch',
  'browser_wait_for_network', 'browser_get_new_tab', 'browser_snapshot', 'browser_download',
]);
const viser = (tool, args) => VISES.has(tool) || (tool === 'browser_network' && args?.action === 'read');

// Felter, der altid bevares fra et lykkedes handlingstrin (§6.9). value / actual / expected er ALDRIG med.
const BEVARES = ['note', 'hint', 'active_note'];

const erObjekt = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const SKEMA = new Map(TOOLS.map((t) => [t.name, t.inputSchema]));

// ── Vaerdier agenten selv har skrevet eller sat (review F4, rettet i review 2 R2) ───────────────────────────────────────
// «De vaerdier du fylder ind gentages ikke»: et trins linje bygges kun af vaelger/adresse, men det stoppende trins HELE svar og alt,
// der gemmes af det, er udvidelsens eget svar, og et fill-svar baerer vaerdien (value, actual, expected). Derfor skjules de her.
// Hvilke felter: dem der SKRIVER eller SAETTER noget paa siden eller i browserens lager. press_key er med vilje ikke med (key er et
// tastenavn som Enter, ikke en feltvaerdi, og svaret skal vise det), heller ikke fetch (body/headers sendes, men svaret er en
// laesning), execute_script (kode) og upload (stier). Laesende trin skjules ALDRIG: en side kan med rette vise en tekst, der ligner.
// Review 2 R2: skjulet maa aldrig aendre det, agenten handler paa. En fast fejlkode (paused-by-user) staar urort, felterne url,
// selector, title, tab_url, frame_url, method, session og tab_id ligesaa, og i fri tekst skjules en vaerdi kun som et helt ord:
// «user» rammer ikke «paused-by-user» eller «username».
export const SKJULT_FELT = '[hidden in browser_batch: run this step alone to see it]';
export const SKJULT_VAERDI = '[value you sent]';
const SKJULTE_SVARFELTER = new Set(['value', 'actual', 'expected']);
const ALDRIG_SKJULT = new Set(['url', 'selector', 'title', 'tab_url', 'frame_url', 'method', 'session', 'tab_id']);
const FAST_KODE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;   // paused-by-user, tab-closed, maybe_landed: aldrig et skjult ord
const VAERDI_ARGS = {
  browser_fill: ['value'],
  browser_set_combobox: ['value', 'values'],
  browser_select_option: ['option', 'value', 'label'],   // value og label er udvidelsens aliasser for option
  browser_set_date: ['date'],
  browser_set_local_storage: ['value'],
  browser_set_cookies: ['value', 'cookies'],             // cookies[].value
  browser_handle_dialog: ['text'],                       // teksten i en prompt()
};

/** De sendte vaerdier paa 3 tegn eller mere, laengste foerst; null = trinnet baerer ingen vaerdier (intet skjules). */
export function sendteVaerdier(tool, args) {
  const felter = Object.hasOwn(VAERDI_ARGS, tool) ? VAERDI_ARGS[tool] : null;
  if (!felter) return null;
  const ud = new Set();
  const tag = (v) => { if (typeof v === 'string' && v.length >= 3) ud.add(v); };
  for (const f of felter) {
    const v = args?.[f];
    if (f === 'cookies') { if (Array.isArray(v)) for (const c of v) tag(c?.value); }
    else if (Array.isArray(v)) v.forEach(tag);
    else tag(v);
  }
  return [...ud].sort((a, b) => b.length - a.length);
}

/** Trinnets egen vaelger og adresse: de staar i trinnets linje, og en fejltekst, der gentager dem, skal blive staaende som den er. */
const vaernAf = (args) => [args?.selector, args?.url].filter((s) => typeof s === 'string' && s.length > 0);

const regexTegn = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * En masker til fri tekst: hver sendt vaerdi bliver SKJULT_VAERDI, men kun som et helt ord (hverken lige efter eller lige foer
 * [A-Za-z0-9_-]), og aldrig inde i trinnets egen vaelger eller adresse (`vaern`). Alt er ET gennemloeb med alle alternativer, laengste
 * foerst (ved lige laengde vinder vaerdien): en erstatning laeses ikke igen. `taeller.n` taeller, hvad der faktisk blev skjult.
 */
function lavMasker(vaerdier, vaern = []) {
  const taeller = { n: 0 };
  if (!vaerdier?.length) return { taeller, masker: (t) => t };
  const alt = [...new Set(vaerdier)].map((t) => ({ t, vaerdi: true }));
  for (const t of new Set(vaern)) if (!vaerdier.includes(t)) alt.push({ t, vaerdi: false });
  alt.sort((a, b) => b.t.length - a.t.length || Number(b.vaerdi) - Number(a.vaerdi));
  const re = new RegExp(alt.map((a) => (a.vaerdi ? `(?<![A-Za-z0-9_-])(${regexTegn(a.t)})(?![A-Za-z0-9_-])` : `(${regexTegn(a.t)})`)).join('|'), 'g');
  const masker = (t) => (typeof t !== 'string' ? t : t.replace(re, (...m) => {
    const i = m.findIndex((g, k) => k > 0 && typeof g === 'string');   // hvilken gruppe ramte
    if (!alt[i - 1].vaerdi) return m[0];
    taeller.n++;
    return SKJULT_VAERDI;
  }));
  return { taeller, masker };
}

/**
 * Et trins svar uden de vaerdier, agenten sendte: i et JSON-svar bliver tekstfelterne value / actual / expected (paa alle dybder)
 * SKJULT_FELT, og i den frie tekst bliver hver sendt vaerdi paa 3+ tegn SKJULT_VAERDI (som helt ord, se lavMasker). Faste fejlkoder
 * (error / code) og felterne url, selector, title, tab_url, frame_url, method, session og tab_id roeres aldrig. Giver en ny liste, naar
 * noget blev skjult, og ellers `content` selv (saa kalderen kan se, at intet blev aendret); et element, der intet fik skjult, er det
 * oprindelige. Et trin, der ikke baerer vaerdier, faar sin egen liste og sine egne elementer tilbage.
 */
export function skjulSvar(tool, args, content) {
  const vaerdier = sendteVaerdier(tool, args);
  if (!vaerdier) return content;
  const { taeller, masker } = lavMasker(vaerdier, vaernAf(args));
  const gaa = (x) => {
    if (typeof x === 'string') return masker(x);
    if (Array.isArray(x)) return x.map(gaa);
    if (erObjekt(x)) return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, felt(k, y)]));
    return x;
  };
  const felt = (k, y) => {
    if (ALDRIG_SKJULT.has(k)) return y;
    if (typeof y === 'string') {
      if (SKJULTE_SVARFELTER.has(k)) { taeller.n++; return SKJULT_FELT; }
      if ((k === 'error' || k === 'code') && FAST_KODE.test(y)) return y;
    }
    return gaa(y);
  };
  const ud = content.map((c) => {
    if (c?.type !== 'text' || typeof c.text !== 'string') return c;
    const foer = taeller.n;
    let j = null; try { j = JSON.parse(c.text); } catch {}
    const ny = j !== null && typeof j === 'object' ? JSON.stringify(gaa(j), null, 2) : masker(c.text);
    return taeller.n === foer ? c : { ...c, text: ny };
  });
  return taeller.n === 0 ? content : ud;
}

// ── Validering ──────────────────────────────────────────────────────────────────────────────────────────────────────

// Aliasserne, som udvidelsen tager imod, foer `required` tjekkes (§6.6). Udvidelsens egne linjer: select_option
// `params.option ?? params.value ?? params.label`, execute_script og select_frame `params.script`, upload_file og drop_file
// `files || file || file_path`, set_cookies `cookies[]`. Kun KOPIEN til tjekket aendres; trinnet sendes uaendret af sted.
export function normaliser(tool, args) {
  const n = { ...args };
  const udenKrav = new Set();
  if (tool === 'browser_select_option') {
    const o = args.option ?? args.value ?? args.label;
    if (o !== undefined) n.option = o;
  } else if (tool === 'browser_execute_script' || tool === 'browser_select_frame') {
    if (n.code == null && typeof args.script === 'string') n.code = args.script;
  } else if (tool === 'browser_upload_file' || tool === 'browser_drop_file') {
    const f = Array.isArray(args.files) ? args.files : [args.files || args.file || args.file_path].filter(Boolean);
    if (f.length) n.files = f; else delete n.files;
  } else if (tool === 'browser_set_cookies') {
    if (Array.isArray(args.cookies)) { udenKrav.add('name'); udenKrav.add('value'); }
  }
  return { n, udenKrav };
}

function typeFejl(v, def) {
  if (Array.isArray(def.enum) && !def.enum.includes(v)) return `must be one of ${def.enum.map((x) => JSON.stringify(x)).join(', ')}`;
  if (typeof v === 'string' && def.pattern && !new RegExp(def.pattern).test(v)) return 'must contain non-whitespace text';
  if (typeof v === 'string' && def.minLength && v.length < def.minLength) return 'must not be empty';
  switch (def.type) {
    case 'string': return typeof v === 'string' ? null : 'must be a string';
    case 'number': return typeof v === 'number' && Number.isFinite(v) ? null : 'must be a number';
    case 'integer': return Number.isInteger(v) ? null : 'must be an integer';
    case 'boolean': return typeof v === 'boolean' ? null : 'must be true or false';
    case 'object': {
      if (!erObjekt(v)) return 'must be an object';
      for (const k of def.required || []) if (v[k] === undefined) return `field "${k}" is required`;
      if (def.properties) {
        for (const [k, x] of Object.entries(v)) {
          if (!Object.hasOwn(def.properties, k)) return `field "${k}" is unknown`;
          const f = typeFejl(x, def.properties[k]);
          if (f) return `field "${k}" ${f}`;
        }
      }
      return null;
    }
    case 'array': {
      if (!Array.isArray(v)) return 'must be an array';
      if (def.minItems && v.length < def.minItems) return 'must not be empty';
      if (def.items) {
        for (let i = 0; i < v.length; i++) {
          const f = typeFejl(v[i], def.items);
          if (f) return `item ${i + 1} ${f}`;
        }
      }
      return null;
    }
    default: return null;
  }
}

// Existing aliases stay accepted; unknown keys must not silently disappear.
const ALIAS_FELTER = {
  browser_select_option: { value: 'option', label: 'option' },
  browser_execute_script: { script: 'code' },
  browser_select_frame: { script: 'code' },
  browser_upload_file: { file_path: 'file' },
  browser_drop_file: { file_path: 'file' },
};
function skemaFejl(tool, n, udenKrav, original = n) {
  const skema = SKEMA.get(tool);
  const props = skema.properties || {};
  const fejl = [];
  for (const k of skema.required || []) {
    if (!udenKrav.has(k) && n[k] === undefined) fejl.push(`"${k}" is required`);
  }
  if (skema.anyOf && !skema.anyOf.some(s => s.required.every(k => n[k] !== undefined))) {
    fejl.push(skema.anyOf.map(s => s.required.map(k => `"${k}" is required`).join(' and ')).join(' OR '));
  }
  for (const [k, v] of Object.entries(original)) {
    const alias = ALIAS_FELTER[tool];
    const def = Object.hasOwn(props, k) ? props[k] : alias && Object.hasOwn(alias, k) ? props[alias[k]] : null;
    if (!def) { fejl.push(`"${k}" is an unknown field`); continue; }
    // files:"a.txt" is a supported legacy alias. Other wrong types are not normalized away.
    const value = k === 'files' && typeof v === 'string' && ['browser_upload_file', 'browser_drop_file'].includes(tool) ? n.files : v;
    const f = typeFejl(value, def);
    if (f) fejl.push(`"${k}" ${f}`);
  }
  return fejl;
}

// Det, der staar i udvidelsens kode, men ikke i skemaet: et trin uden det ville fejle dér - og det er bedre at sige her.
function ekstraFejl(tool, n) {
  const fejl = [];
  if (tool === 'browser_drop_file' && !n.files) fejl.push('"files" (or "file", "file_path") is required');
  if (tool === 'browser_upload_file' && !n.files) fejl.push('"files" is required (or "file", "file_path")');
  if (tool === 'browser_set_cookies' && Array.isArray(n.cookies)) {
    n.cookies.forEach((c, i) => {
      if (!erObjekt(c) || typeof c.name !== 'string' || typeof c.value !== 'string') fejl.push(`"cookies" item ${i + 1} needs a string name and a string value`);
    });
  }
  if (tool === 'browser_scroll') {
    if (n.selector === undefined && n.x === undefined && n.y === undefined) fejl.push('"selector", "x" or "y" is required');
    if (n.selector !== undefined) {
      if (!n.selector?.trim?.()) fejl.push('"selector" must not be empty');
      for (const k of ['x', 'y']) if (n[k] !== undefined) fejl.push(`"${k}" cannot be combined with "selector"; scroll to the element or by pixels in separate calls`);
    }
  }
  if (tool === 'browser_fetch') {
    try {
      const u = new URL(n.url);
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === '127.0.0.1')) {
        fejl.push('"url" must use HTTPS; plain HTTP is allowed only for 127.0.0.1 by the extension');
      }
      if (u.username || u.password) fejl.push('"url" must not contain credentials; use "headers" for authentication');
    } catch { fejl.push('"url" must be an absolute HTTPS URL (or HTTP to 127.0.0.1)'); }
    const method = typeof n.method === 'string' ? n.method.toUpperCase() : 'GET';
    if (!/^[!#$%&'*+.^_`|~0-9A-Z-]+$/.test(method) || ['CONNECT', 'TRACE', 'TRACK'].includes(method)) fejl.push('"method" must be an HTTP method supported by fetch');
    if (n.body !== undefined && ['GET', 'HEAD'].includes(method)) fejl.push('"body" cannot be used with GET or HEAD; set "method" to the intended method');
    if (erObjekt(n.headers)) {
      if (Object.values(n.headers).some(v => typeof v !== 'string')) fejl.push('"headers" values must be strings');
      try { new Headers(n.headers); } catch { fejl.push('"headers" must contain valid HTTP header names and values'); }
    }
  }
  return fejl;
}

/** Shared preflight for individual calls and batch steps. Never changes the sent arguments. */
export function validerKald(tool, args) {
  if (!SKEMA.has(tool)) return ['"name" is an unknown tool'];
  if (!erObjekt(args)) return ['"arguments" must be an object'];
  const { n, udenKrav } = normaliser(tool, args);
  return [...skemaFejl(tool, n, udenKrav, args), ...ekstraFejl(tool, n)];
}

/**
 * Tjekker HELE kaldet, foer noget sendes. `hj` = { frist(tool, args) -> ms, stiTjek(tool, args) -> tekst | null }.
 * Giver { ok: true, trin, budget, partition } eller { ok: false, fejl: [{ step, tool, problems }] } (step null = selve kaldet).
 */
export function valider(args, hj) {
  const fejl = [];
  const generelt = (...p) => fejl.push({ step: null, tool: null, problems: p });
  if (!erObjekt(args)) return { ok: false, fejl: [{ step: null, tool: null, problems: ['the arguments must be an object with a "steps" array'] }] };
  for (const k of Object.keys(args)) if (!Object.hasOwn(SKEMA.get('browser_batch').properties, k)) generelt(`"${k}" is an unknown field`);

  let budget = BUDGET_STANDARD_MS;
  if (args.budget_ms !== undefined) {
    if (typeof args.budget_ms !== 'number' || !Number.isFinite(args.budget_ms)) generelt('"budget_ms" must be a number');
    else if (args.budget_ms < BUDGET_MIN_MS || args.budget_ms > BUDGET_MAX_MS) generelt(`"budget_ms" must be between ${BUDGET_MIN_MS} and ${BUDGET_MAX_MS}`);
    else budget = args.budget_ms;
  }
  if (args.partition !== undefined && typeof args.partition !== 'string') generelt('"partition" must be a string');
  const steps = args.steps;
  if (!Array.isArray(steps)) {
    generelt('"steps" is required and must be an array of { tool, args }');
    return { ok: false, fejl };
  }
  if (steps.length === 0) generelt('"steps" is empty: there is nothing to run');
  if (steps.length > MAKS_TRIN) generelt(`a batch holds at most ${MAKS_TRIN} steps, this one has ${steps.length}`);

  const trin = [];
  let billeder = 0;
  steps.slice(0, MAKS_TRIN).forEach((s, i) => {
    const nr = i + 1;
    const p = [];
    const fejlHer = () => fejl.push({ step: nr, tool: erObjekt(s) && typeof s.tool === 'string' ? s.tool.slice(0, 60) : null, problems: p });
    if (!erObjekt(s)) { p.push('a step is an object { "tool": "browser_...", "args": { ... } }'); return fejlHer(); }
    for (const k of Object.keys(s)) if (!['tool', 'args'].includes(k)) p.push(`"${k}" is an unknown step field`);
    const tool = s.tool;
    if (typeof tool !== 'string' || !SKEMA.has(tool)) { p.push(typeof tool === 'string' ? 'unknown tool' : '"tool" must be the name of a browser_ tool'); return fejlHer(); }
    if (Object.hasOwn(UDELUKKEDE, tool)) { p.push(`${tool} cannot be a step: ${UDELUKKEDE[tool]}`); return fejlHer(); }
    const a = s.args === undefined ? {} : s.args;
    if (!erObjekt(a)) { p.push('"args" must be an object'); return fejlHer(); }
    if (Object.hasOwn(a, 'partition')) {
      p.push('"partition" belongs at the top level of browser_batch, never inside a step: all steps run on the batch\'s own lane');
      return fejlHer();
    }
    const { n } = normaliser(tool, a);
    p.push(...validerKald(tool, a));
    if (tool === 'browser_handle_dialog' && n.wait === true) {
      p.push('"wait": true holds the call until a dialog opens, and a batch cannot wait for something no later step can cause; arm without wait and put the step that opens the dialog right after it');
    }
    // En armering staar lige foer det trin, der aabner dialogen (§6.8): som sidste trin har den intet at vente paa.
    if (tool === 'browser_handle_dialog' && nr === steps.length) {
      p.push('a dialog handler is armed for the NEXT dialog, so the step that opens the dialog must come right after it');
    }
    if (tool === 'browser_screenshot' && ++billeder > MAKS_SKAERMBILLEDER) {
      p.push(`a batch holds at most ${MAKS_SKAERMBILLEDER} screenshots; send the rest as a separate call`);
    }
    if (!p.length) {
      const frist = hj.frist(tool, n);
      if (frist > budget) {
        p.push(`${tool} can take up to ${sek(frist)} s, more than the batch budget of ${sek(budget)} s; ` +
          `send it alone, or raise budget_ms (at most ${BUDGET_MAX_MS / 1000} s) when it must stay in the batch`);
      }
      // Stiens regler (skaermbillede, PDF, upload) afgoeres nu - en forkert sti i trin 5 maa ikke koste de fire foerste.
      const sti = hj.stiTjek(tool, a);
      if (sti) p.push(sti);
    }
    if (p.length) return fejlHer();
    trin.push({ nr, tool, args: a, frist: hj.frist(tool, n) });
  });
  if (fejl.length) return { ok: false, fejl };
  return { ok: true, trin, budget, partition: typeof args.partition === 'string' ? args.partition : undefined };
}

/** Svaret ved en afvisning: intet er sendt til udvidelsen. */
export function afvisning(fejl) {
  return {
    ok: false,
    error: 'invalid-batch',
    sent: false,
    steps: fejl,
    note: 'Nothing was sent to the browser: the whole batch is checked before any step runs. Fix the listed steps and send the batch again.',
  };
}

// ── Et trins svar ───────────────────────────────────────────────────────────────────────────────────────────────────

export function laesSvar(svar) {
  const content = Array.isArray(svar?.content) ? svar.content : [];
  const foerste = content.find((c) => c && c.type === 'text' && typeof c.text === 'string');
  let json = null;
  if (foerste) { try { const x = JSON.parse(foerste.text); if (erObjekt(x)) json = x; } catch {} }
  return { content, json, tekst: foerste ? foerste.text : '', billeder: content.filter((c) => c && c.type === 'image').length, fejl: svar?.isError === true };
}

// Hvad et POSITIVT svar er, pr. vaerktoej (§6.2). Standarden er ok:true; de rene laesninger har ingen ok-noegle og kendes paa
// deres egen form. Et svar i en form, der ikke er kendt, er ikke positivt.
const POSITIV = {
  browser_screenshot: (j, l) => l.billeder > 0,
  browser_wait: (j) => j.found === true,
  browser_get_page_content: (j) => typeof j.content === 'string',
  browser_extract_list: (j) => Array.isArray(j.rows),
  browser_execute_script: (j) => Object.hasOwn(j, 'result') || j.method === 'debugger',
  browser_select_frame: (j) => Object.hasOwn(j, 'result') || j.method === 'debugger',
  browser_list_tabs: (j) => Array.isArray(j.tabs),
  browser_list_frames: (j) => Array.isArray(j.frames),
  browser_get_cookies: (j) => Array.isArray(j.cookies),
  browser_get_local_storage: (j) => Object.hasOwn(j, 'value') || j.method === 'debugger',
  browser_console_logs: (j) => Array.isArray(j.logs),
  browser_get_new_tab: (j) => typeof j.id === 'number',
  browser_switch_tab: (j) => typeof j.id === 'number',   // svaret er fanen ({ id, url, title, windowFocused, visibility }) uden ok-noegle
  browser_set_cookies: (j) => Array.isArray(j.results) && j.results.length > 0 && j.results.every((r) => r && r.ok === true),
};

// En fejlkode er udvidelsens egen tekst og kan gentage en sendt vaerdi (select_option: «set "<option>"»): den skjules FOER den klippes
// til 60. Review 2 R2: en fast kode (paused-by-user) er aldrig en vaerdi og roeres ikke; det, der ikke er en kode, er fri tekst.
const kodeAf = (v, sendte, vaern) => {
  const t = typeof v === 'string' && !FAST_KODE.test(v) ? lavMasker(sendte, vaern).masker(v) : v;
  return typeof t === 'string' && t.trim() ? t.replace(/\s+/g, ' ').trim().slice(0, 60) : 'error';
};

/**
 * Dommen over ét trins svar. Giver { positiv, haard, usikker, kode }:
 *   haard   - batchen stopper her (fejl, ulaeseligt svar, dialog, captcha, felt der ikke er sat, ...)
 *   usikker - handlingen er sendt, men virkningen er ikke bevist (maybe_landed, unknown, unverified, cleared_by_page): kun
 *             laesninger maa koere efter den (§6.5)
 * `sendte` er de vaerdier, trinnet selv sendte (sendteVaerdier): en fejltekst, der gentager dem, skjules (en fast kode aldrig);
 * `vaern` er trinnets vaelger og adresse (vaernAf), som en fejltekst maa gentage uden at blive aendret.
 */
export function vurder(tool, laest, sendte = [], vaern = []) {
  const j = laest.json;
  const haard = (kode) => ({ positiv: false, haard: kode, usikker: null, kode });
  if (laest.fejl) return haard(kodeAf(j?.error, sendte, vaern));
  if (!j) return tool === 'browser_screenshot' && laest.billeder > 0 ? { positiv: true, haard: null, usikker: null, kode: null } : haard('unreadable-answer');
  if (Object.hasOwn(j, 'error')) return haard(kodeAf(j.error, sendte, vaern));
  if (j.dialog_open) return haard('dialog_open');
  if (j.captcha_detected) return haard('captcha_detected');
  if (j.unchanged === true) return haard('unchanged');
  if (j.differs === true) return haard('differs');
  // Review F1: ok:true og alligevel POSITIVT bevis for, at vaerdien ikke naaede siden (fill.framework_did_not_hear: feltet viser
  // teksten, men sidens egen tilstand har ikke hoert den). Et trin efter det ville sende en tom formular.
  if (j.framework_did_not_hear === true) return haard('framework_did_not_hear');
  for (const [kode, er] of [
    ['maybe_landed', j.maybe_landed === true],
    // browser_scroll siger unknown, naar siden stod samme sted efter rulningen (bunden er naaet, eller en glidende rulning er
    // ikke naaet i mål): det siger intet om, at et senere trin kan staa paa det, og noten foelger med paa linjen.
    ['unknown', j.unknown === true && tool !== 'browser_scroll'],
    // verificeret:false er fill-reservevejen, der ikke kunne laese feltet bagefter (ok:true, men uden bevis).
    ['unverified', j.unverified === true || j.verificeret === false],
    // cleared_by_page: filen sad i feltet, da siden fik change, men siden har tomt feltet siden (laest og beholdt, eller afvist?).
    ['cleared_by_page', j.cleared_by_page === true],
  ]) {
    if (er) return { positiv: false, haard: null, usikker: kode, kode };
  }
  if (j.ok === false) return haard('ok-false');
  const test = POSITIV[tool];
  if (!(test ? test(j, laest) : j.ok === true)) return haard('not-confirmed');
  return { positiv: true, haard: null, usikker: null, kode: null };
}

// ── Loebet ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const sek = (ms) => (ms % 1000 === 0 ? String(ms / 1000) : (ms / 1000).toFixed(1));
const rens = (t) => String(t).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
/** Linjens etiket: kun vaelger eller adresse (hvidliste), aldrig value / actual / expected / tekst. */
export function etiket(args) {
  const v = typeof args?.selector === 'string' ? args.selector : typeof args?.url === 'string' ? args.url : '';
  const r = rens(v);
  return r.length > 80 ? r.slice(0, 79) + '…' : r;
}

/**
 * Koerer trinene ét ad gangen. Alt, der kraever serveren, kommer ind som funktioner:
 *   udfoer(trin)     -> svaret fra kaldVaerktoej (aldrig kast - et kast tolkes som et ulaeseligt svar)
 *   aborteret()      -> er klientens kald afbrudt?
 *   forbindelseFejl()-> null, eller en tekst, hvis udvidelsens forbindelse/banen ikke er den, batchen startede med
 *   nu()             -> klokken i ms
 *   start            -> hvornaar batchen begyndte (budgettet regnes herfra; standard: nu)
 * Giver { koert, aarsag, fejl, afbrudt, armet, netStart }.
 */
export async function koerTrin(trin, { udfoer, aborteret, forbindelseFejl, nu, budget, start = nu() }) {
  const koert = [];
  let aarsag = null;
  let usikker = null;      // det foerste usikre trin: derefter maa kun laesninger koere
  let fejl = false;        // et trin stoppede batchen, eller banen/forbindelsen svigtede
  let armet = null;        // nr paa en armering, hvis udloeser ikke har koert
  let parRest = 0;         // 1 = det naeste trin er udloeseren til en armering (budget og afbrydelse tjekkes ikke igen)

  for (let i = 0; i < trin.length; i++) {
    const t = trin[i];
    const udloeser = parRest > 0;
    parRest = 0;
    if (usikker && !erLaesende(t.tool, t.args)) {
      aarsag = `step ${usikker.nr} answered ${usikker.kode}: whether it took effect is not proven, so only reading steps may follow it, and step ${t.nr} is an action`;
      break;
    }
    if (!udloeser) {
      if (aborteret()) { aarsag = 'the client cancelled the call'; break; }
      // En armering og dens udloeser tjekkes samlet, foer armeringen: en batch maa ikke stoppe mellem dem (§6.8).
      const par = t.tool === 'browser_handle_dialog' && i + 1 < trin.length;
      const behov = par ? Math.max(t.frist, trin[i + 1].frist) : t.frist;
      if (budget - (nu() - start) < behov) {
        aarsag = `the time budget of ${sek(budget)} s is used (step ${t.nr} can take up to ${sek(behov)} s)`;
        break;
      }
      if (par) parRest = 1;
    }
    const fejlTekst = forbindelseFejl();
    if (fejlTekst) { aarsag = fejlTekst; fejl = true; break; }

    let svar;
    try { svar = await udfoer(t); } catch (e) { svar = { content: [{ type: 'text', text: `Error: ${rens(e?.message || e)}` }], isError: true }; }
    const laest = laesSvar(svar);
    const v = vurder(t.tool, laest, sendteVaerdier(t.tool, t.args) || [], vaernAf(t.args));
    const post = { nr: t.nr, tool: t.tool, args: t.args, label: etiket(t.args), svar, laest, v };
    koert.push(post);
    // Review 2 R3: en udloeser, der svarede sent:false, naaede aldrig siden - armeringen staar da stadig (op til 30 s).
    if (t.tool === 'browser_handle_dialog' && v.positiv) armet = t.nr; else if (!naaedeIkke(post)) armet = null;

    if (v.haard) { aarsag = `step ${t.nr} stopped the batch (${v.kode})`; fejl = true; break; }
    if (v.usikker) { usikker ??= { nr: t.nr, kode: v.kode }; fejl = true; continue; }
    if (t.tool === 'browser_get_new_tab') {
      aarsag = 'browser_get_new_tab ends a batch: the new tab is not the active tab until browser_switch_tab makes it so, so send the steps that follow in a new call';
      break;
    }
  }
  // En netvaerksoptagelse, der blev startet her og ikke stoppet, bliver ved - det siges i svaret (§6.12).
  let netStart = null;
  for (const k of koert) {
    if (k.tool !== 'browser_network' || !k.v.positiv) continue;
    if (k.args?.action === 'start') netStart = k.nr; else if (k.args?.action === 'stop') netStart = null;
  }
  // Armeringen staar kun som aaben, naar udloeseren ikke koerte: batchen stoppede foer den, eller den svarede sent:false (R3).
  const aaben = armet !== null && (koert.length < trin.length || naaedeIkke(koert[koert.length - 1]));
  return { koert, aarsag, fejl, afbrudt: aborteret(), armet: aaben ? armet : null, netStart };
}

// ── Svaret ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Klipper en laesning til `maks` tegn og beholder gyldig JSON, naar det kan lade sig goere (afkortet/tegn_i_alt staar saa endnu). */
export function klipJson(tekst, maks) {
  if (tekst.length <= maks) return { tekst, afkortet: false, laengde: tekst.length };
  let j = null; try { j = JSON.parse(tekst); } catch {}
  if (erObjekt(j)) {
    for (let runde = 0; runde < 8; runde++) {
      const s = JSON.stringify(j, null, 2);
      if (s.length <= maks) return { tekst: s, afkortet: true, laengde: tekst.length };
      const laengste = Object.entries(j).filter(([, v]) => typeof v === 'string').sort((a, b) => b[1].length - a[1].length)[0];
      if (!laengste) break;
      const [k, v] = laengste;
      j[k] = v.slice(0, Math.max(0, v.length - (s.length - maks) - 40));
    }
  }
  return { tekst: tekst.slice(0, maks), afkortet: true, laengde: tekst.length };
}

const kort = (t, maks) => { const r = rens(t); return r.length > maks ? r.slice(0, maks - 1) + '…' : r; };

// Review F2: et stoppende trin, hvis svar siger sent:false (paused-by-user, navigation-in-progress, session-changed, ...), naaede aldrig
// siden. Det staar i `koert` (dets linje og HELE svar skal med), men det KOERTE ikke: «Steps 1-k ran - do not resend them» maa ikke
// taelle det, ellers tror agenten, at trinnet er gjort, og sender ikke det trin, der ikke skete. Alt andet end sent:false (true,
// 'unknown', mangler) taeller som koert: der er ikke bevis for, at det ikke naaede siden.
// A refused tab id is a thrown error without JSON: it did nothing either.
const naaedeIkke = (k) => Boolean(k?.v?.haard) && (k.laest?.json?.sent === false || /^Error: Tab \S+ does not belong to this session/.test(k.laest?.tekst || ''));
const antalKoert = (r) => (r.koert.length > 0 && naaedeIkke(r.koert[r.koert.length - 1]) ? r.koert.length - 1 : r.koert.length);

/**
 * Bygger svaret i dele: én linje pr. trin der koerte, laesningernes tekst under deres linje, billeder, to afsluttende linjer
 * og det stoppende trins HELE svar til sidst (uden de vaerdier, agenten selv sendte, se skjulSvar). Teksten er hoejst SVAR_TEGN;
 * det stoppende svar tages foerst af pladsen. Hver del er { c, samlet, laes, fuld }: `c` er elementet, `samlet` at det bygges her og
 * maa slaas sammen med naboen, `laes` at det er en laesnings tekst (1) eller dens klippelinje ('klip'), `fuld` at det er det stoppende svar.
 */
function byggDele(r, antal) {
  const ikkePositive = r.koert.filter((k) => !k.v.positiv);
  const stop = ikkePositive.map((k) => ({ k, indhold: skjulSvar(k.tool, k.args, k.laest.content) }));
  const stopTegn = stop.reduce((s, { indhold }) => s + indhold.reduce((x, c) => x + (c?.type === 'text' ? c.text.length : 0), 0) + 80, 0);
  const afsnit = r.koert.map((k) => {
    const ok = k.v.positiv;
    const hoved = `${ok ? '✓' : '✗'} ${k.nr} ${k.tool}${k.label ? ' ' + k.label : ''}${ok ? '' : ' - ' + k.v.kode}`;
    const linjer = [hoved];
    let laes = null;
    const items = [];
    if (ok && k.tool === 'browser_screenshot') {
      items.push(...k.laest.content);
    } else if (ok && viser(k.tool, k.args)) {
      laes = k.laest.tekst;
    } else if (ok && k.laest.json) {
      const j = k.laest.json;
      const { masker } = lavMasker(sendteVaerdier(k.tool, k.args) || [], vaernAf(k.args));
      for (const f of BEVARES) if (typeof j[f] === 'string' && j[f].trim()) linjer.push(`   ${f}: ${kort(masker(j[f]), 400)}`);
      if (j.stale === true) linjer.push('   stale: true');
      if (j.differs === true) linjer.push('   differs: true');
    }
    // Én gang-advarsler fra serveren (efter det foerste tekstelement) mistes ikke, selv om trinnet er et handlingstrin.
    const advarsler = k.laest.content.filter((c, idx) => c?.type === 'text' && idx > 0 && c.text.startsWith('\n⚠️')).map((c) => c.text);
    return { k, linjer, laes, items, advarsler };
  });

  const afslut = [];
  const koert = antalKoert(r);
  const udenSend = koert < r.koert.length ? r.koert[koert] : null;   // F2: det stoppende trin, der ikke naaede siden
  afslut.push(koert === 0 ? 'No steps ran.' : `Steps 1-${koert} ran - do not resend them.`);
  if (koert < antal) {
    const hvorfor = udenSend ? `step ${udenSend.nr} answered ${udenSend.v.kode} and sent nothing` : (r.aarsag || 'the batch stopped');
    afslut.push(`Steps ${koert + 1}-${antal} not run (${hvorfor}).`);
  }
  if (r.netStart) afslut.push(`Note: the network capture started in step ${r.netStart} is still running; stop it with browser_network (action "stop") when you are done.`);
  if (r.armet) afslut.push(`Note: step ${r.armet} armed a dialog handler, and the step that should open the dialog did not run. The handler expires by itself (30 s at most).`);

  const fast = afsnit.reduce((s, a) => s + a.linjer.join('\n').length + 1 + a.items.reduce((x, c) => x + (c.type === 'text' ? c.text.length : 0), 0), 0) +
    afslut.join('\n').length + stopTegn;
  let plads = Math.max(0, SVAR_TEGN - fast);

  const dele = [];
  const bygget = (text, laes = false) => dele.push({ c: { type: 'text', text }, samlet: true, laes });
  const urort = (c, fuld = false) => dele.push({ c, samlet: false, fuld });   // serverens og udvidelsens egne elementer roeres aldrig
  for (const a of afsnit) {
    bygget(a.linjer.join('\n'));
    if (a.laes !== null) {
      let { tekst, afkortet, laengde } = klipJson(a.laes, LAES_TEGN);
      let skaaret = afkortet;
      if (tekst.length > plads) { tekst = tekst.slice(0, plads); skaaret = true; }
      plads -= tekst.length;
      // Review 3 N1: kun en REN laesning maa udelades af noten med «read the page again». fetch (ogsaa POST), execute_script,
      // extract_list, select_frame og get_new_tab viser ogsaa deres svar, men de kan ikke koeres igen uden at goere noget igen.
      const igen = erLaesende(a.k.tool, a.k.args);
      if (tekst) bygget(tekst, igen);
      if (skaaret) bygget(`[cut: ${tekst.length} of ${laengde} characters shown; one step shows at most ${LAES_TEGN} and the whole answer at most ${SVAR_TEGN}. Run the step alone to read all of it]`, igen ? 'klip' : false);
    }
    for (const c of a.items) urort(c);
    for (const w of a.advarsler) urort({ type: 'text', text: w });
  }
  bygget(afslut.join('\n'));
  for (const { k, indhold } of stop) {
    // «unchanged» gaelder udvidelsens svar; kun de vaerdier, agenten selv sendte, er skjult (og det siges, hvor de er det).
    // skjulSvar giver listen selv tilbage, naar intet blev skjult: overskriften siger kun «hidden», naar der er noget.
    const skjult = indhold !== k.laest.content;
    urort({ type: 'text', text: `Full answer of step ${k.nr} (${k.tool}), ${skjult ? 'with the values you sent hidden' : 'unchanged'}:` });
    for (const c of indhold) urort(c, true);
  }
  return { dele, medFejl: r.fejl || ikkePositive.length > 0 };
}

/** Delene som MCP-elementer: det, der er bygget her, slaas sammen til ét element, serverens egne elementer staar som de er. */
function samlDele(dele) {
  const content = [];
  let sidste = null;
  for (const d of dele) {
    if (!d.samlet) { sidste = null; content.push(d.c); continue; }
    if (sidste) sidste.text += '\n' + d.c.text;
    else { sidste = { type: 'text', text: d.c.text }; content.push(sidste); }
  }
  return content;
}

/**
 * Noten, der gemmes paa banen, naar klienten opgav kaldet: opgivelseslinjen og alle svarets tekstelementer, hver for sig, saa
 * samlRest kan skelne det, der kan kortes (laesningernes tekst, `laes`), fra det, der aldrig klippes: trinlinjerne, de afsluttende
 * linjer og det stoppende svar (`fuld`, kun en sidste udvej).
 */
function noteAfDele(dele, r, antal) {
  return [{ type: 'text', text: afbrudtNote(r, antal) },
    ...dele.filter((d) => d.c?.type === 'text').map((d) => ({ type: 'text', text: d.c.text, ...(d.laes ? { laes: d.laes } : {}), ...(d.fuld ? { fuld: true } : {}) }))];
}

/** Svaret og (til en opgivet batch) noten, bygget af de samme dele. */
export function byggSvarOgNote(r, antal) {
  const { dele, medFejl } = byggDele(r, antal);
  return { svar: { content: samlDele(dele), ...(medFejl ? { isError: true } : {}) }, note: noteAfDele(dele, r, antal) };
}

/** Bygger MCP-svaret (se byggDele). */
export const byggSvar = (r, antal) => byggSvarOgNote(r, antal).svar;

/** Teksten, der lægges foran næste svar paa banen, naar klienten opgav et kald, der alligevel koerte. */
export function afbrudtNote(r, antal) {
  const k = antalKoert(r);
  return (k === 0 ? 'The previous batch on this lane ran no steps; its answer did not reach you.'
    : `The previous batch on this lane ran steps 1-${k} of ${antal}; its answer did not reach you - do not resend them. What it returned follows.`);
}

// ── Noterne, der venter paa banen (review F3, rettet i review 2 R1) ─────────────────────────────────────────────────────

const restMarkoer = (n, maks) => `${n} older ${n === 1 ? 'note' : 'notes'} about batches whose answers did not reach you ${n === 1 ? 'was' : 'were'} dropped here: ` +
  `together they were more than ${maks} characters.`;
const udeladt = (n) => `[the page text this step read (${n} characters) was left out of this note to keep it short: read the page again]`;
const tegnI = (items) => items.reduce((s, c) => s + (typeof c?.text === 'string' ? c.text.length : 0), 0);

/**
 * Laegger en opgivet batchs note (en liste af tekstelementer, se noteAfDele) til dem, der allerede venter paa banen, aeldste foerst -
 * en anden opgivet batch maa ikke overskrive den foerste. Det samlede tekstomfang holdes under `maks`, og i denne raekkefoelge:
 *   1. laesningernes tekst (elementer med `laes`) bliver en linje om, at den er udeladt og skal laeses igen, aeldste note foerst;
 *      trinlinjerne, de afsluttende linjer (ogsaa om netvaerksoptagelsen og den armerede dialog) og det stoppende svar roeres ikke
 *   2. de aeldste HELE noter droppes, og én linje siger hvor mange (den taeller med i `maks`)
 *   3. sidste udvej, kun naar den nyeste note alene stadig er for lang: det stoppende svar klippes bagfra, og til sidst beholdes kun
 *      notens begyndelse, og det siges
 * `rest` er det, der staar paa banen ({ tabt, noter: [[element]] }) eller null.
 */
export function samlRest(rest, nyeItems, maks = SVAR_TEGN) {
  const noter = [...(rest?.noter || []), nyeItems].map((n) => n.map((c) => ({ ...c })));
  let tabt = rest?.tabt || 0;
  const markoer = () => (tabt > 0 ? restMarkoer(tabt, maks).length : 0);
  const over = () => noter.reduce((s, n) => s + tegnI(n), 0) + markoer() - maks;

  for (const note of noter) {
    for (let i = 0; i < note.length && over() > 0; i++) {
      if (note[i].laes !== true) continue;
      let j = i, n = 0;
      for (; j < note.length && note[j].laes; j++) if (note[j].laes === true) n += note[j].text.length;   // teksten og dens klippelinje
      const linje = udeladt(n);
      if (linje.length < tegnI(note.slice(i, j))) note.splice(i, j - i, { type: 'text', text: linje });
      else i = j - 1;
    }
  }
  while (noter.length > 1 && over() > 0) { noter.shift(); tabt++; }
  if (over() > 0) {
    const KLIPPET = '[cut: the rest of this answer was left out of the note]';
    for (let i = noter[0].length - 1; i >= 0 && over() > 0; i--) {
      const c = noter[0][i];
      if (c.fuld && c.text.length > KLIPPET.length) c.text = c.text.slice(0, Math.max(0, c.text.length - over() - KLIPPET.length)) + KLIPPET;
    }
  }
  if (over() > 0) {
    const KLIP = `[cut: this note was longer than ${maks} characters; only its start is kept]`;
    let plads = Math.max(0, maks - markoer() - KLIP.length - 1);
    const ud = [];
    for (const c of noter[0]) {
      if (plads <= 0) break;
      const t = String(c.text).slice(0, plads);
      ud.push({ ...c, text: t });
      plads -= t.length;
    }
    ud.push({ type: 'text', text: KLIP });
    noter[0] = ud;
  }
  return { tabt, noter };
}

/** Det, der laegges foran naeste svar paa banen: linjen om droppede noter (hvis der er en), saa noterne, aeldste foerst (kun type og tekst). */
export function restTilSvar(rest, maks = SVAR_TEGN) {
  return [...(rest.tabt > 0 ? [{ type: 'text', text: restMarkoer(rest.tabt, maks) }] : []), ...rest.noter.flat().map((c) => ({ type: 'text', text: c.text }))];
}
