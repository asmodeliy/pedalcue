import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { crc32 } from '../vendor/frost/web/pedal.js';
import { buildPresetRecord } from '../vendor/frost/web/demo_store.js';
import { checkPreset } from '../vendor/frost/web/store.js';

const S = createRequire(import.meta.url)('../web/pedal-settings.js');
const word = (b, at) => new DataView(b.buffer, b.byteOffset).getUint32(at, true);

test('an empty pedal reads as the firmware defaults', () => {
  const v = S.decode(null);
  assert.equal(v.inGain, 0);
  assert.equal(v.outLevel, 100);
  assert.equal(v.setlistHold, 1);
  assert.equal(v.tempoLight, 1);
  assert.equal(v.directMonitor, 1);
  assert.equal(v.bluetooth, 1);
  assert.equal(v.chainSize, 1);
  assert.equal(v.tunerRef, 440);
});

test('every setting survives a write and keeps what the app does not edit', () => {
  const group = new Uint8Array(4032);
  group[10] = 57;   // last preset
  group[13] = 1;    // factory state
  group[100] = 0xab; // setlist data after the record
  const values = {};
  for (const f of S.FIELDS) values[f.key] = f.options ? f.options.at(-1)[0] : f.min;
  const out = S.encode(group, values, crc32);
  assert.deepEqual(S.decode(out), values);
  assert.equal(out[10], 57);
  assert.equal(out[13], 1);
  assert.equal(out[100], 0xab);
  assert.deepEqual([out[0], out[1], out[2]], [0x46, 0x47, 1]);
  assert.equal(word(out, 60), crc32(out.subarray(0, 60)));
  assert.equal(group[4], 0, 'input is not modified');
});

test('values outside the firmware limits are refused before writing', () => {
  const v = S.decode(null);
  assert.throws(() => S.encode(null, { ...v, inGain: 21 }, crc32));
  assert.throws(() => S.encode(null, { ...v, brightness: 55 }, crc32));
  assert.throws(() => S.encode(null, { ...v, home: 4 }, crc32));
});

test('a damaged record is not silently used', () => {
  const out = S.encode(null, { ...S.decode(null), inGain: 5 }, crc32);
  out[4] ^= 1;
  assert.throws(() => S.decode(out, crc32));
});

test('CTL assignment changes only the mask and reseals the preset', () => {
  const chain = { types: [62, 61, 3, 0, 255, 255, 255, 255, 255], enabled: [1, 1, 1, 1, 0, 0, 0, 0, 0], values: [], order: [0, 1, 2, 3, 4, 5, 6, 7, 8], cabs: [] };
  const rec = buildPresetRecord('Yellow', chain);
  assert.equal(S.ctlMask(rec), 0);
  const next = S.withCtl(rec, 0b101, crc32);
  checkPreset(next);
  assert.equal(S.ctlMask(next), 0b101);
  assert.equal(S.ctlMask(rec), 0);
  const diff = [...next.keys()].filter((i) => next[i] !== rec[i] && i < next.length - 4);
  assert.deepEqual(diff, [30]);
});
