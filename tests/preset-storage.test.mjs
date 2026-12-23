// The preset manager runs the official Frost storage code; check the flows it uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PedalFiles, Store, SetlistStore, convertIr, parsePresetFile } from '../bundles/preset-library.mjs';
import { crc32 } from '../vendor/frost/web/pedal.js';
import { fakePedal } from './fake-pedal.mjs';

const FrostTone = createRequire(import.meta.url)('../web/frost-tone.js');
const catalog = JSON.parse(readFileSync(new URL('../vendor/frost/web/effects.json', import.meta.url)));

function preset(name) {
  const record = new Uint8Array(364);
  record.set([0x46, 0x50, 2, 9]);
  record.set([...name].map((c) => c.charCodeAt(0)), 4);
  for (let i = 0; i < 9; i += 1) { record[21 + i] = i; record[32 + 36 * i] = 255; }
  record.fill(255, 356, 360);
  new DataView(record.buffer).setUint32(360, crc32(record.subarray(0, 360)), true);
  return record;
}

async function setup() {
  const pedal = fakePedal(catalog);
  const files = new PedalFiles(pedal.ask);
  const store = new Store(files, (await files.who()).storage);
  return { pedal, store };
}

const names = async (store) => Object.fromEntries(Object.entries(await store.presets()).map(([i, p]) => [i, p.name]));

test('rename, copy and swap keep the other presets', async () => {
  const { store } = await setup();
  await store.presetPut(0, preset('Clean'));
  await store.presetPut(57, preset('Yellow'));
  await store.presetRename(57, 'Yellow+');
  await store.presetPut(58, await store.presetGet(57));
  await store.presetSwap(0, 58);
  assert.deepEqual(await names(store), { 0: 'Yellow+', 57: 'Yellow+', 58: 'Clean' });
});

test('a backup restores presets that were changed later', async () => {
  const { store } = await setup();
  await store.presetPut(3, preset('Keep'));
  const backup = await store.backup();
  await store.presetRename(3, 'Changed');
  await store.presetPut(4, preset('Extra'));
  await store.restore(backup);
  assert.deepEqual(await names(store), { 3: 'Keep' });
});

test('a cabinet WAV is converted and stored', async () => {
  const { store } = await setup();
  const wav = new Uint8Array(44 + 2048);
  const view = new DataView(wav.buffer);
  const text = (at, value) => wav.set([...value].map((c) => c.charCodeAt(0)), at);
  text(0, 'RIFF'); view.setUint32(4, wav.length - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 44100, true); view.setUint32(28, 88200, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, 2048, true); view.setInt16(44, 20000, true);
  await store.irPut(0, convertIr(wav, 'my cab').record);
  assert.equal((await store.irs())[0].label, 'MY CAB');
});

test('a preset file round-trips into another slot and a slot can be cleared', async () => {
  const { store } = await setup();
  await store.presetPut(2, preset('Share'));
  const file = parsePresetFile(JSON.stringify(await store.presetFile(2)));
  await store.presetImport(9, file);
  await store.presetDelete(2);
  assert.deepEqual(await names(store), { 9: 'Share' });
});

test('included assets reuse an identical copy, else take a free place', () => {
  const record = (crc) => { const r = new Uint8Array(8); new DataView(r.buffer).setUint32(4, crc, true); return r; };
  const stored = { 1: { crc: 111 }, 2: { crc: 222 } };
  const plan = FrostTone.placeAssets([{ number: 7, record: record(222) }, { number: 8, record: record(333) }], stored, 1, 63);
  assert.deepEqual(plan, { 7: { to: 2, write: false }, 8: { to: 3, write: true } });
  assert.throws(() => FrostTone.placeAssets([{ number: 1, record: record(9) }], stored, 1, 2), /자리/);
});

test('the app setlist is sent to the pedal with printable names', async () => {
  const { store } = await setup();
  const data = FrostTone.pedalSetlist([
    { song: 'Coldplay — Yellow', parts: [{ label: '리듬', slot: 57, presetName: 'Yellow Rhythm' }] },
    { song: '아이유 — 밤편지', parts: [{ label: 'A very long part label', slot: 3 }] },
  ]);
  const setlist = new SetlistStore(store);
  await setlist.read();
  await setlist.write(data);
  const back = await new SetlistStore(store).read();
  assert.deepEqual(back.songs.map((s) => s.name), ['Yellow', 'Song 2']);
  assert.deepEqual(back.songs[0].parts, [{ name: 'Yellow Rhythm', preset: 56 }]);
  assert.equal(back.songs[1].parts[0].name, 'A very long part');
  assert.deepEqual(back.order, [0, 1]);
});

test('name lookup supports older pedals and rejects malformed or mixed directory pages', async () => {
  const { pedal, store } = await setup();
  await store.presetPut(0, preset('First'));
  assert.deepEqual(await store.presetNames(), { 0: { name: 'First' } });
  assert.equal(pedal.log.some(p => p[1] === 0x28), false);
  for (const bad of ['epoch', 'length', 'mask', 'position']) {
    const files = new PedalFiles(async req => {
      if (req[1] === 13) return Uint8Array.of(...await pedal.ask(req), 82, 80, 1);
      assert.equal(req[1], 40);
      const reply = new Uint8Array(bad === 'length' ? 56 : 57);
      reply.set([126, 40, 1, bad === 'position' ? 9 : req[2], bad === 'mask' ? 8 : 0, bad === 'epoch' ? req[2] : 0]);
      return reply;
    });
    await files.who();
    await assert.rejects(new Store(files, 3).presetNames(), /Invalid preset directory|Presets changed/);
  }
});
