/**
 * #133 browser_recording: MP4-skriveren i offscreen.js (reviewets T12 for selve skriveren). Blokken skaeres ud af kilden og koeres;
 * filen laeses af proevens egen laeser (hjaelp/mp4-laeser.mjs), ikke af skriveren selv.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mp4Skriver } from './hjaelp/optagelse-blokke.mjs';
import { tjekMp4, aesker } from './hjaelp/mp4-laeser.mjs';

const { mp4Hoved, mp4Fragment, MP4_MEHD_STOERRELSE } = mp4Skriver();
const AVCC = Uint8Array.from([1, 0x42, 0xe0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xe0, 0x28, 1, 0, 2, 0x68, 0xce]);
const billede = (n, fyld) => new Uint8Array(n).fill(fyld);
const saml = (dele) => Buffer.concat(dele.map((d) => Buffer.from(d)));

function fil(fragmenter) {
  const dele = [mp4Hoved({ width: 1280, height: 674, avcC: AVCC })];
  let tid = 0;
  fragmenter.forEach((samples, i) => {
    dele.push(mp4Fragment({ seq: i + 1, baseTime: tid, samples }));
    tid += samples.reduce((a, s) => a + s.dur, 0);
  });
  return saml(dele);
}

test('hovedet: tkhd, mdhd og mvhd har varighed 0, og mvex starter med en free-plads paa 16 byte (mehd\'s stoerrelse)', () => {
  const info = tjekMp4(fil([[{ data: billede(30, 1), key: true, dur: 500 }]]));
  assert.equal(info.mvhdVarighed, 0);
  assert.equal(info.free, true);
  assert.equal(info.mehd, null);
  assert.equal(MP4_MEHD_STOERRELSE, 16);
  assert.deepEqual([info.bredde, info.hoejde], [1280, 674]);
});

test('fragmenterne: sekvens +1, tfdt = forrige tfdt + summen af varighederne, dataoffset ind i mdat, mdat = summen af billederne', () => {
  const f = [
    [{ data: billede(100, 1), key: true, dur: 500 }, { data: billede(40, 2), key: false, dur: 500 }, { data: billede(41, 3), key: false, dur: 501 }],
    [{ data: billede(90, 4), key: true, dur: 2000 }],
    [{ data: billede(80, 5), key: true, dur: 499 }, { data: billede(10, 6), key: false, dur: 1 }],
  ];
  const info = tjekMp4(fil(f));
  assert.equal(info.fragmenter, 3);
  assert.equal(info.billeder, 6);
  assert.equal(info.noegler, 3);
  assert.equal(info.varighedMs, 1501 + 2000 + 500);
  assert.deepEqual(info.fragmentStart, [0, 1501, 3501]);
});

test('et tidspunkt over 2^32 ms skrives som 64 bit i tfdt', () => {
  const stor = 2 ** 32 + 1234;
  const frag = mp4Fragment({ seq: 1, baseTime: stor, samples: [{ data: billede(5, 1), key: true, dur: 10 }] });
  const moof = aesker(frag)[0];
  const traf = aesker(frag, moof.krop, moof.start + moof.stoerrelse).find((a) => a.type === 'traf');
  const tfdt = aesker(frag, traf.krop, traf.start + traf.stoerrelse).find((a) => a.type === 'tfdt');
  const b = Buffer.from(frag);
  assert.equal(b[tfdt.krop], 1, 'tfdt er ikke version 1 (64 bit)');
  assert.equal(b.readUInt32BE(tfdt.krop + 4) * 2 ** 32 + b.readUInt32BE(tfdt.krop + 8), stor);
});

test('et ikke-noeglebillede er markeret som ikke-synk, og et fragment, der starter uden noeglebillede, opdages af laeseren', () => {
  const daarlig = fil([[{ data: billede(10, 1), key: false, dur: 10 }]]);
  assert.throws(() => tjekMp4(daarlig), /starter ikke med et noeglebillede/);
});

test('en fil, der er skaaret midt i et fragment, opdages af laeseren (den slutter ikke ved en aeskegraense)', () => {
  const hel = fil([[{ data: billede(100, 1), key: true, dur: 500 }], [{ data: billede(100, 2), key: true, dur: 500 }]]);
  assert.doesNotThrow(() => tjekMp4(hel));
  assert.throws(() => tjekMp4(hel.subarray(0, hel.length - 7)), /stoerrelse|tilbage/);
});
