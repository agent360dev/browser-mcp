/**
 * #133: proevernes egen laeser af en fragmenteret MP4 (ingen ffmpeg, ingen kode fra produktet). Reviewets T12: hver aeske i den
 * faerdige fil gaas igennem, og alt det, en afspiller hviler paa, tjekkes her - uafhaengigt af skriveren i offscreen.js og af
 * serverens egen laeser i mcp-server/optagelse.js, saa en fejl i en af dem ikke kan skjule sig selv.
 */

const tekst = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));
const u32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u64 = (b, i) => u32(b, i) * 4294967296 + u32(b, i + 4);

/** Aeskerne i `buf` fra `fra` til `til`: [{ type, start, stoerrelse, krop }]. Kaster, hvis en aeske ikke passer. */
export function aesker(buf, fra = 0, til = buf.length) {
  const ud = [];
  let i = fra;
  while (i < til) {
    if (til - i < 8) throw new Error(`en aeske starter ved ${i}, men der er kun ${til - i} byte tilbage`);
    const stoerrelse = u32(buf, i);
    const type = tekst(buf, i + 4, 4);
    if (stoerrelse < 8 || i + stoerrelse > til) throw new Error(`aesken ${type} ved ${i} har stoerrelse ${stoerrelse}, som ikke passer i ${til - i} byte`);
    ud.push({ type, start: i, stoerrelse, krop: i + 8 });
    i += stoerrelse;
  }
  return ud;
}
const boern = (buf, a) => aesker(buf, a.krop, a.start + a.stoerrelse);
const find = (liste, type) => liste.find((a) => a.type === type);
function sti(buf, liste, ...typer) {
  let a = null;
  let l = liste;
  for (const t of typer) {
    a = find(l, t);
    if (!a) return null;
    l = typer.indexOf(t) < typer.length - 1 ? boern(buf, a) : l;
  }
  return a;
}

/**
 * Laeser og tjekker hele filen. Kaster med en forklaring ved det foerste brud paa T12's regler; ellers et sammendrag:
 * { bredde, hoejde, fragmenter, billeder, noegler, varighedMs, mvhdVarighed, mehd, free, fragmentVarigheder, sampleTider }.
 */
export function tjekMp4(buf) {
  const top = aesker(buf);   // ender filen ikke ved en aeskegraense, kaster den her
  if (top[0]?.type !== 'ftyp') throw new Error('filen starter ikke med ftyp');
  const moov = top[1];
  if (moov?.type !== 'moov') throw new Error('anden aeske er ikke moov');
  const mv = boern(buf, moov);
  const mvhd = find(mv, 'mvhd');
  const trak = find(mv, 'trak');
  const mvex = find(mv, 'mvex');
  if (!mvhd || !trak || !mvex) throw new Error('moov mangler mvhd, trak eller mvex');
  const mvhdVarighed = u32(buf, mvhd.krop + 16);
  const tkhd = sti(buf, boern(buf, trak), 'tkhd');
  const mdhd = sti(buf, boern(buf, trak), 'mdia', 'mdhd');
  if (!tkhd || !mdhd) throw new Error('trak mangler tkhd eller mdhd');
  if (u32(buf, tkhd.krop + 20) !== 0) throw new Error(`tkhd har varighed ${u32(buf, tkhd.krop + 20)}, ikke 0`);
  if (u32(buf, mdhd.krop + 16) !== 0) throw new Error(`mdhd har varighed ${u32(buf, mdhd.krop + 16)}, ikke 0`);
  const bredde = u32(buf, tkhd.krop + 76) >>> 16;
  const hoejde = u32(buf, tkhd.krop + 80) >>> 16;
  const ex = boern(buf, mvex);
  const mehdA = find(ex, 'mehd');
  const freeA = find(ex, 'free');
  if (!find(ex, 'trex')) throw new Error('mvex mangler trex');
  if (mehdA && freeA) throw new Error('mvex har baade mehd og free');
  if (!mehdA && !freeA) throw new Error('mvex har hverken mehd eller dens free-plads');
  if ((mehdA || freeA).stoerrelse !== 16) throw new Error(`pladsen til mehd er ${(mehdA || freeA).stoerrelse} byte, ikke 16`);
  if (ex.indexOf(mehdA || freeA) !== 0) throw new Error('mehd/free staar ikke foerst i mvex');
  const mehd = mehdA ? u32(buf, mehdA.krop + 4) : null;

  let forventetSeq = 1;
  let naesteTfdt = 0;
  let billeder = 0;
  let noegler = 0;
  const fragmentVarigheder = [];
  const sampleTider = [];
  const fragmentStart = [];
  for (let k = 2; k < top.length; k += 2) {
    const moof = top[k];
    const mdat = top[k + 1];
    if (moof.type !== 'moof') throw new Error(`aeske ${k} er ${moof.type}, ikke moof`);
    if (!mdat || mdat.type !== 'mdat') throw new Error(`moof ved ${moof.start} efterfoelges ikke af en mdat`);
    const mf = boern(buf, moof);
    const mfhd = find(mf, 'mfhd');
    const traf = find(mf, 'traf');
    if (!mfhd || !traf) throw new Error('moof mangler mfhd eller traf');
    const seq = u32(buf, mfhd.krop + 4);
    if (seq !== forventetSeq) throw new Error(`mfhd har sekvens ${seq}, ventede ${forventetSeq}`);
    forventetSeq++;
    const tf = boern(buf, traf);
    const tfhd = find(tf, 'tfhd');
    const tfdt = find(tf, 'tfdt');
    const trun = find(tf, 'trun');
    if (!tfhd || !tfdt || !trun) throw new Error('traf mangler tfhd, tfdt eller trun');
    if ((u32(buf, tfhd.krop) & 0x020000) === 0) throw new Error('tfhd har ikke default-base-is-moof');
    const tid = buf[tfdt.krop] === 1 ? u64(buf, tfdt.krop + 4) : u32(buf, tfdt.krop + 4);
    if (tid !== naesteTfdt) throw new Error(`tfdt i fragment ${seq} er ${tid}, ventede ${naesteTfdt} (forrige tfdt + summen af dets varigheder)`);
    const flag = u32(buf, trun.krop) & 0xffffff;
    if (flag !== 0x000701) throw new Error(`trun har flag ${flag.toString(16)}, ventede 701`);
    const antal = u32(buf, trun.krop + 4);
    const dataOffset = u32(buf, trun.krop + 8);
    if (antal < 1) throw new Error(`fragment ${seq} har ingen billeder`);
    if (moof.start + dataOffset !== mdat.krop) throw new Error(`trun's dataoffset peger paa ${moof.start + dataOffset}, mdat's data starter ved ${mdat.krop}`);
    let sum = 0;
    let dur = 0;
    fragmentStart.push(tid);
    for (let j = 0; j < antal; j++) {
      const o = trun.krop + 12 + j * 12;
      const d = u32(buf, o);
      const s = u32(buf, o + 4);
      const f = u32(buf, o + 8);
      if (d < 1 || d > 3600000) throw new Error(`billede ${j} i fragment ${seq} har varighed ${d}`);
      const synk = (f & 0x00010000) === 0;
      if (j === 0 && !synk) throw new Error(`fragment ${seq} starter ikke med et noeglebillede`);
      if (synk) noegler++;
      sampleTider.push(tid + dur);
      sum += s;
      dur += d;
    }
    if (sum !== mdat.stoerrelse - 8) throw new Error(`mdat i fragment ${seq} er ${mdat.stoerrelse - 8} byte, billederne er ${sum}`);
    billeder += antal;
    fragmentVarigheder.push(dur);
    naesteTfdt = tid + dur;
  }
  return { bredde, hoejde, fragmenter: fragmentVarigheder.length, billeder, noegler, varighedMs: naesteTfdt, mvhdVarighed, mehd,
    free: Boolean(freeA), fragmentVarigheder, sampleTider, fragmentStart };
}
