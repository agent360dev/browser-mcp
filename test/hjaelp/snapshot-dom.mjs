/**
 * A small DOM model for the page function of browser_snapshot (extension/background.js, snapshotSide), row 2.5a.
 *
 * Why it exists: snapshotSide runs in a page, and the tests may not start a browser. It asks the page for what a real one answers: the elements of the
 * document and of open shadow roots, attributes, labels, boxes, styles, the element at a point, and CSS selectors - the ones the function itself writes
 * (#id with escapes, tag[attr="v"], [attr="v"], parent > child:nth-of-type(n), and the comma list it uses to look for a control inside a wrapper).
 * A selector the model cannot read throws a SyntaxError, as a browser does for a text selector, so «invalid selector» is testable.
 *
 *   const m = lavSide();
 *   const knap = m.el('button', { id: 'go', tekst: 'Send' });
 *   const svar = m.koer(snapshotKilde, [200, null, ...moenstre]);
 */

const HEX = /[0-9a-fA-F]/;

// One identifier or quoted value with CSS escapes: \3X<space> (a hex code point) or \<char>. Stops at an unescaped stop character.
function laesTekst(s, i, stop) {
  let ud = '';
  while (i < s.length && !stop.includes(s[i])) {
    if (s[i] === '\\') {
      i += 1;
      if (HEX.test(s[i] || '')) {
        let h = '';
        while (h.length < 6 && HEX.test(s[i] || '')) { h += s[i]; i += 1; }
        if (s[i] === ' ') i += 1;
        ud += String.fromCodePoint(parseInt(h, 16));
      } else { ud += s[i]; i += 1; }
    } else { ud += s[i]; i += 1; }
  }
  return [ud, i];
}

function parseKompound(s) {
  const k = { tag: null, id: null, attrs: [], nth: null, alle: false };
  let i = 0;
  const m = /^(\*|[a-zA-Z][\w-]*)/.exec(s);
  if (m) { k.tag = m[1] === '*' ? null : m[1].toLowerCase(); k.alle = m[1] === '*'; i = m[0].length; }
  while (i < s.length) {
    if (s[i] === '#') { const [v, j] = laesTekst(s, i + 1, '[:#.'); if (!v) throw new SyntaxError('model: empty id in ' + s); k.id = v; i = j; }
    else if (s[i] === '[') {
      const [navn, j] = laesTekst(s, i + 1, '=]');
      if (s[j] === ']') { k.attrs.push([navn, null]); i = j + 1; continue; }
      if (s[j + 1] !== '"') throw new SyntaxError('model: unquoted attribute value in ' + s);
      const [v, j2] = laesTekst(s, j + 2, '"');
      if (s[j2] !== '"' || s[j2 + 1] !== ']') throw new SyntaxError('model: bad attribute selector ' + s);
      k.attrs.push([navn, v]); i = j2 + 2;
    } else if (s.startsWith(':nth-of-type(', i)) {
      const j = s.indexOf(')', i);
      k.nth = Number(s.slice(i + 13, j));
      if (!Number.isInteger(k.nth) || k.nth < 1) throw new SyntaxError('model: bad nth-of-type in ' + s);
      i = j + 1;
    } else throw new SyntaxError(`model: cannot read the selector «${s}» at ${i}`);
  }
  if (!k.alle && !k.tag && !k.id && !k.attrs.length && !k.nth) throw new SyntaxError('model: empty selector');
  return k;
}

// A selector list (comma) of chains (' > ') of compounds.
function parseVaelger(s) {
  const lister = [];
  let dyb = 0, citat = false, start = 0;
  const dele = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i += 1; continue; }
    if (c === '"') citat = !citat;
    else if (!citat && c === '[') dyb += 1;
    else if (!citat && c === ']') dyb -= 1;
    else if (!citat && !dyb && c === ',') { dele.push(s.slice(start, i)); start = i + 1; }
  }
  dele.push(s.slice(start));
  for (const d of dele) {
    const kaede = [];
    let st = 0, q = false, b = 0;
    const t = d.trim();
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c === '\\') { i += 1; continue; }
      if (c === '"') q = !q;
      else if (!q && c === '[') b += 1;
      else if (!q && c === ']') b -= 1;
      else if (!q && !b && t.startsWith(' > ', i)) { kaede.push(parseKompound(t.slice(st, i))); st = i + 3; i += 2; }
    }
    kaede.push(parseKompound(t.slice(st)));
    lister.push(kaede);
  }
  return lister;
}

class Skyggerod {
  constructor(vaert) { this.nodeType = 11; this.host = vaert; this.children = []; this.parentNode = null; }
  querySelectorAll(s) { return soeg(this, s); }
  querySelector(s) { return soeg(this, s)[0] || null; }
}

function passerKompound(el, k) {
  if (k.tag && el.localName !== k.tag) return false;
  if (k.id !== null && el.id !== k.id) return false;
  for (const [n, v] of k.attrs) { const a = el.getAttribute(n); if (a === null || (v !== null && a !== v)) return false; }
  if (k.nth !== null) {
    const sam = (el.parentNode?.children || []).filter((c) => c.localName === el.localName);
    if (sam.indexOf(el) + 1 !== k.nth) return false;
  }
  return true;
}
function passerKaede(el, kaede) {
  let n = el;
  for (let i = kaede.length - 1; i >= 0; i--) {
    if (!n || n.nodeType !== 1 || !passerKompound(n, kaede[i])) return false;
    n = n.parentNode;
  }
  return true;
}
function soeg(rod, s) {
  const lister = parseVaelger(s);
  const ud = [];
  const gaa = (n) => { for (const c of n.children) { if (lister.some((k) => passerKaede(c, k))) ud.push(c); gaa(c); } };
  gaa(rod);
  return ud;
}
function alleUnder(rod) {
  const ud = [];
  const gaa = (n) => { for (const c of n.children) { ud.push(c); gaa(c); } };
  gaa(rod);
  return ud;
}

export function lavSide() {
  const orden = [];
  class El {
    constructor(tag, o = {}) {
      this.localName = tag; this.tagName = tag.toUpperCase(); this.nodeType = 1;
      this.attrs = { ...(o.attrs || {}) };
      if (o.id) this.attrs.id = o.id;
      this.children = []; this.parentNode = null; this.shadowRoot = null; this.assignedSlot = null;
      this.rect = o.rect || [10, 10, 120, 28];
      this.lag = o.lag || 0;
      this.stil = { visibility: o.skjult ? 'hidden' : 'visible', display: o.ingen ? 'none' : 'block', opacity: '1', ...(o.stil || {}) };
      this.egenTekst = o.tekst || '';
      this.k = o.k;                       // the test's own name for the element
      this.labels = [];
      this._v = o.vaerdi ?? '';
      this.laesninger = 0;                // how many times the value was read: a field that must stay unread stays at 0
      this.checked = !!o.checked;
      this.disabled = !!o.disabled;
      this.readOnly = !!o.readOnly;
      this.multiple = !!o.multiple;
      this.size = o.size ?? 0;
      this.open = o.open;
      if (tag === 'input') this.type = String(this.attrs.type || 'text').toLowerCase();
      if (tag === 'button') this.type = String(this.attrs.type || 'submit').toLowerCase();
      this.nr = orden.length; orden.push(this);
    }
    get id() { return this.attrs.id ?? ''; }
    get name() { return this.attrs.name ?? ''; }
    get textContent() { return this.egenTekst + this.children.map((c) => c.textContent).join(''); }
    get innerText() { return this.textContent; }
    // The element's own text first (one text node), then its child elements: the order a walk over a label's contents reads them in.
    get childNodes() { return [...(this.egenTekst ? [{ nodeType: 3, nodeValue: this.egenTekst }] : []), ...this.children]; }
    get value() { this.laesninger += 1; return this._v; }
    set value(v) { this._v = String(v); }
    get selectedOptions() { return this.children.filter((c) => c.localName === 'option' && c.selected); }
    get text() { return this.textContent; }
    getAttribute(n) { return n in this.attrs ? String(this.attrs[n]) : null; }
    hasAttribute(n) { return n in this.attrs; }
    querySelectorAll(s) { return soeg(this, s); }
    querySelector(s) { return soeg(this, s)[0] || null; }
    getRootNode() { let n = this; while (n.parentNode) n = n.parentNode; return n.host ? n : document; }
    getBoundingClientRect() {
      const [x, y, width, height] = this.stil.display === 'none' ? [0, 0, 0, 0] : this.rect;
      return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height };
    }
  }
  const html = new El('html', { rect: [0, 0, 1200, 800] });
  const body = new El('body', { rect: [0, 0, 1200, 800] });
  html.children.push(body); body.parentNode = html; html.parentNode = null;
  const alleEl = () => [html, ...alleUnder(html)];
  const synligKaede = (e) => { for (let n = e; n && n.stil; n = n.parentNode || n.host) if (n.stil.display === 'none' || n.stil.visibility === 'hidden') return false; return true; };
  const document = {
    nodeType: 9, documentElement: html, body, baseURI: 'https://x.example/side', URL: 'https://x.example/side',
    children: [html],
    querySelectorAll: (s) => (s === '*' ? alleEl() : soeg({ children: [html] }, s)),
    querySelector: (s) => (s === '*' ? html : soeg(document, s)[0] || null),
    getElementById: (id) => alleEl().find((e) => e.id === id) || null,
    elementFromPoint(x, y) {
      const k = alleEl().filter((e) => synligKaede(e) && e.rect && (() => { const r = e.getBoundingClientRect(); return r.width > 0 && x >= r.left && x < r.right && y >= r.top && y < r.bottom; })());
      return k.sort((a, b) => (a.lag - b.lag) || (a.nr - b.nr)).at(-1) || null;
    },
  };
  const window = { innerWidth: 1200, innerHeight: 800 };
  const location = { href: 'https://x.example/side' };
  const getComputedStyle = (e) => e.stil;
  return {
    document, window, location, getComputedStyle, body, html,
    el(tag, o = {}, foraeldre = body) {
      const e = new El(tag, o);
      e.parentNode = foraeldre; foraeldre.children.push(e);
      return e;
    },
    label(input, tekst, o = {}, foraeldre = body) {
      const l = this.el('label', { tekst, ...o }, foraeldre);
      input.labels.push(l);
      return l;
    },
    skygge(vaert) { const r = new Skyggerod(vaert); vaert.shadowRoot = r; return r; },
    iSkygge(rod, tag, o = {}) { const e = new El(tag, o); e.parentNode = rod; rod.children.push(e); return e; },
    alle: alleEl,
    globaler() { return { document, window, location, getComputedStyle }; },
    /** Runs a function source (a page function of the extension) with this page as its globals. */
    koer(kilde, args) {
      const fn = new Function('document', 'window', 'location', 'getComputedStyle', 'return (' + kilde + ')')(document, window, location, getComputedStyle);
      return JSON.parse(JSON.stringify(fn(...args)));
    },
  };
}

/** The source of one top-level function of a file, up to its closing brace at column 0. Throws instead of cutting. */
export function funktionsKilde(kilde, navn) {
  const a = kilde.indexOf(`function ${navn}(`);
  if (a < 0) throw new Error(`function ${navn} was not found`);
  const b = kilde.indexOf('\n}\n', a);
  if (b < 0) throw new Error(`the end of function ${navn} was not found`);
  return kilde.slice(a, b + 2);
}
