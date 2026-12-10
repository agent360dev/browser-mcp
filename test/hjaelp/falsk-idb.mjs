/**
 * #188 (del 2b): en lille IndexedDB til proever, der koerer udvidelsens EGEN kode (offscreen.js) uden Chrome.
 *
 * Samme overflade som Chromes (open, onupgradeneeded, transaction, objectStore, get/put/delete/getAll, oncomplete), asynkron, og vaerdier
 * kopieres med structuredClone ind og ud - saa en CryptoKey bevarer sin `extractable`, praecis som i Chrome. Det er hele pointen: proeven af
 * «K kan ikke tages ud» ser det, udvidelsen faktisk har lagt i lageret.
 *
 * `fejl.put = true` faar naeste skrivning til at fejle (et fuldt eller blokeret lager).
 */
export class FalskIDB {
  constructor() {
    this.baser = new Map();     // navn -> { version, stores: Map(navn -> { keyPath, data: Map }) }
    this.fejl = { put: false, open: false };
    this.antalPut = 0;
  }

  open(navn, version = 1) {
    const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
    setTimeout(() => {
      if (this.fejl.open) { req.error = new Error('the key store could not be opened'); req.onerror?.({ target: req }); return; }
      let base = this.baser.get(navn);
      const ny = !base;
      if (ny) { base = { version, stores: new Map() }; this.baser.set(navn, base); }
      // Som i Chrome: en aaben med et hoejere versionsnummer end det gemte kalder onupgradeneeded (med oldVersion), og lageret faar nummeret.
      const gammel = ny ? 0 : base.version;
      const opgrader = ny || version > base.version;
      if (opgrader) base.version = version;
      req.result = lavDb(this, base);
      if (opgrader) req.onupgradeneeded?.({ target: req, oldVersion: gammel, newVersion: version });
      req.onsuccess?.({ target: req });
    }, 0);
    return req;
  }

  /** Det, der ligger i lageret, set udefra (en kopi). */
  laes(base, store, noegle) {
    const s = this.baser.get(base)?.stores.get(store);
    const v = s?.data.get(noegle);
    return v === undefined ? undefined : structuredClone(v);
  }
  alle(base, store) {
    const s = this.baser.get(base)?.stores.get(store);
    return s ? [...s.data.values()].map((v) => structuredClone(v)) : [];
  }
  /** Lader en proeve lægge en post ind uden om udvidelsen (en tidligere parring). */
  saet(base, store, keyPath, vaerdi) {
    let b = this.baser.get(base);
    if (!b) { b = { version: 1, stores: new Map() }; this.baser.set(base, b); }
    let s = b.stores.get(store);
    if (!s) { s = { keyPath, data: new Map() }; b.stores.set(store, s); }
    s.data.set(vaerdi[keyPath], structuredClone(vaerdi));
  }
}

function lavDb(idb, base) {
  const db = {
    onversionchange: null, onclose: null,
    objectStoreNames: { contains: (n) => base.stores.has(n) },
    close() {},
    createObjectStore(navn, { keyPath }) {
      const s = { keyPath, data: new Map() };
      base.stores.set(navn, s);
      return lavStore(idb, s, null);
    },
    transaction(navne, tilstand = 'readonly') {
      const liste = Array.isArray(navne) ? navne : [navne];
      for (const n of liste) if (!base.stores.has(n)) throw new Error(`no such store: ${n}`);
      const tx = { oncomplete: null, onerror: null, onabort: null, error: null, tilstand, afventer: 0, faerdig: false };
      tx.objectStore = (navn) => lavStore(idb, base.stores.get(navn), tx);
      // En transaktion er fuldfoert, naar alle foresporgsler har svaret og ingen nye kom i samme taek.
      tx.proev = () => {
        setTimeout(() => {
          if (tx.afventer === 0 && !tx.faerdig) { tx.faerdig = true; tx.oncomplete?.({ target: tx }); }
        }, 0);
      };
      tx.proev();
      return tx;
    },
  };
  return db;
}

function lavStore(idb, s, tx) {
  const anmod = (arbejde, skriver) => {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
    if (tx) tx.afventer++;
    setTimeout(() => {
      try {
        if (skriver && idb.fejl.put) throw new Error('QuotaExceededError');
        req.result = arbejde();
        req.onsuccess?.({ target: req });
      } catch (e) {
        req.error = e;
        req.onerror?.({ target: req });
        if (tx) { tx.error = e; tx.faerdig = true; tx.onabort?.({ target: tx }); }
        return;
      } finally {
        if (tx) { tx.afventer--; if (!tx.faerdig) tx.proev(); }
      }
    }, 0);
    return req;
  };
  return {
    get: (noegle) => anmod(() => { const v = s.data.get(noegle); return v === undefined ? undefined : structuredClone(v); }, false),
    getAll: () => anmod(() => [...s.data.values()].map((v) => structuredClone(v)), false),
    put: (vaerdi) => anmod(() => { idb.antalPut++; s.data.set(vaerdi[s.keyPath], structuredClone(vaerdi)); return vaerdi[s.keyPath]; }, true),
    delete: (noegle) => anmod(() => { s.data.delete(noegle); return undefined; }, true),
  };
}
