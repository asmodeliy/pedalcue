import { readFileSync } from 'node:fs';
import { catalogInput, parseCapture, installCapture, capturePreset, previewTone, verifyCapture } from '../bundles/nam-install.mjs';
import { Store, PedalFiles } from '../bundles/preset-library.mjs';
import { fakePedal } from './fake-pedal.mjs';

import assert from 'node:assert/strict';
import test from 'node:test';
import { calibrateOutput } from '../bundles/nam-quality.mjs';
import { crc32 } from '../vendor/frost/web/pedal.js';
import { checkPreset, presetAssets } from '../vendor/frost/web/store.js';
import { inputCalibration } from '../vendor/frost/web/converter/convert.js';

const block = index => 32 + 36 * index;

function template() {
  const record = new Uint8Array(364);
  const data = new DataView(record.buffer);
  record.set([0x46, 0x50, 2, 9]);
  record.set([1, 0, 1, 2, 3, 4, 5, 6, 7, 8], 20);
  [32, 48, 3, 0, 255, 255, 255, 255, 255].forEach((type, index) => record.set([type, 1], block(index)));
  data.setFloat32(block(2) + 4, 1.6, true);
  data.setFloat32(block(2) + 12, 7900, true);
  data.setUint16(356, 8, true);
  data.setUint32(360, crc32(record.subarray(0, 360)), true);
  return record;
}

test('capture output is raised only within the measured peak envelope', () => {
  const result = calibrateOutput({ rms: .02, peak: .09 }, { peak: .20 });
  assert.ok(result.level > 50);
  assert.ok(result.rms >= .049 && result.rms <= .05);
  assert.equal(calibrateOutput({ rms: .003, peak: .01 }, { peak: .02 }), null);
  assert.equal(calibrateOutput({ rms: .04, peak: .13 }, { peak: 1.60 }), null);
});

test('missing NAM input calibration does not introduce an 8 dB boost', () => {
  for (const value of [null, '', ' ', undefined]) {
    assert.equal(inputCalibration({ metadata: { input_level_dbu: value } }).gain, 1);
  }
  assert.equal(inputCalibration({ metadata: { input_level_dbu: 8 } }).applied, true);
});

test('a full capture excludes stock gain, gate and cabinet and uses the recommended effects', () => {
  const record = capturePreset(template(), 'Full', 4, true, 68,
    { eq: { bass: -2, mid: 1 }, delayMs: 381, delayMix: 10, reverbMix: 12 });
  const data = new DataView(record.buffer);
  checkPreset(record);
  assert.deepEqual(Array.from({ length: 5 }, (_, i) => record[block(i)]), [33, 17, 19, 255, 255]);
  assert.deepEqual(presetAssets(record), { models: [4], cabs: [] });
  assert.equal(data.getFloat32(block(0) + 12, true), 68);
  assert.equal(data.getFloat32(block(0) + 16, true), -2);
  assert.equal(data.getFloat32(block(1) + 12, true), 381);
});

test('an amp head retains its cabinet asset but leaves its stock gain behind', () => {
  const record = capturePreset(template(), 'Head', 5, false, 70);
  const data = new DataView(record.buffer);
  checkPreset(record);
  assert.equal(record[block(1)], 3);
  assert.equal(data.getFloat32(block(1) + 4, true), 1);
  assert.deepEqual(presetAssets(record), { models: [5], cabs: [9] });
});

test('TONE3000 search keeps model names and sends only IDs from trusted tone links', () => {
  assert.deepEqual(catalogInput(' 5150 '), { keywords: '5150', toneId: 0 });
  for (const link of ['https://www.tone3000.com/tones/fender-twin-47109?token=test#more',
    'tone3000.com/tones/47109/', 'https://tone3000.com/tones/amp-5150-47109']) {
    assert.deepEqual(catalogInput(link), { keywords: '', toneId: 47109 });
  }
  for (const link of ['', 'https://tone3000.com.example.org/tones/twin-12',
    'https://test@tone3000.com/tones/12', 'https://tone3000.com/tones/0',
    'http://tone3000.com/tones/12', 'https://www.tone3000.com/users/12',
    'https://tone3000.com:8080/tones/12', 'https://tone3000.com/tones/twin']) {
    assert.equal(catalogInput(link), null);
  }
});

test('local A2 files and downloaded captures use the same bounded input checks', () => {
  const layer = { channels: 8, kernel_sizes: [2], dilations: [4], activation: 'LeakyReLU' };
  const model = { architecture: 'WaveNet', config: { layers: [layer] }, weights: [1] };
  const parse = obj => parseCapture(new TextEncoder().encode(JSON.stringify(obj)));
  assert.deepEqual(parse(model), model);
  const container = { architecture: 'SlimmableContainer', config: { submodels: [{ max_value: 1, model }] } };
  assert.deepEqual(parse(container), container);
  assert.throws(() => parse({ ...model, architecture: 'LSTM' }));
  assert.throws(() => parse({ ...model, weights: [null] }));
  layer.activation = 'Tanh';
  assert.throws(() => parse(container));
  layer.activation = 'LeakyReLU';
  layer.channels = 65536;
  assert.throws(() => parse(container));
});

test('GP-5 direct installation preserves reserved and used slots and stops on a full bank', async () => {
  const { ask, log } = fakePedal(JSON.parse(readFileSync(new URL('../vendor/frost/web/effects.json', import.meta.url))));
  const store = new Store(new PedalFiles(ask), 3);
  await store.presetPut(1, template());
  await store.presetPut(54, template());
  const record = new Uint8Array(400);
  record.set(new TextEncoder().encode('TWIN'));
  new DataView(record.buffer).setUint32(396, crc32(record.subarray(0, 396)), true);
  const input = { preset: 1, name: 'Twin', record, level: 55, fullCapture: false, reserved: new Set([56,57,58,59]) };
  const installed = await installCapture(ask, input, () => {});
  assert.equal(installed.patch, 55);
  assert.deepEqual(await store.presetGet(54), template());
  assert.deepEqual(await store.ampGet(installed.model), record);
  assert.deepEqual(presetAssets(await store.presetGet(55)), { models: [installed.model], cabs: [9] });
  log.length = 0;
  await assert.rejects(installCapture(ask, { ...input, name: 'Other' }, () => {}), /가득/);
  assert.ok(!log.some(packet => [7, 8].includes(packet[1])));
  await installed.rollback();
  assert.equal(await store.presetGet(55), null);
  assert.deepEqual(await store.presetGet(1), template());
});

test('a full bank can audition a model with its cab and EQ, without changing any preset', async () => {
  const catalog = JSON.parse(readFileSync(new URL('../vendor/frost/web/effects.json', import.meta.url)));
  const { ask, log } = fakePedal(catalog);
  const store = new Store(new PedalFiles(ask), 3);
  for (let i = 0; i < 60; ++i) await store.presetPut(i, template());
  const record = new Uint8Array(400);
  record.set(new TextEncoder().encode('TWIN'));
  new DataView(record.buffer).setUint32(396, crc32(record.subarray(0, 396)), true);
  const input = { modelOnly: true, preset: 1, name: 'Twin', record, level: 55, fullCapture: false,
    settings: { eq: { bass: -2, mid: 1 }, delayMix: 12, reverbMix: 10 } };
  const saved = await installCapture(ask, input, () => {});
  assert.equal(saved.model, 1);
  assert.deepEqual(await store.ampGet(1), record);
  for (let i = 0; i < 60; ++i) assert.deepEqual(await store.presetGet(i), template());
  const tone = previewTone(saved.preview, catalog);
  assert.deepEqual(tone.chain.map(block => block.type), [33, 3, 17, 19]);
  assert.equal(tone.chain[1].cab, 9);
  assert.equal(tone.chain[1].params.VOL, 50);
  assert.equal(tone.chain[0].params.LEVEL, 55);
  assert.equal(tone.chain[0].params.BASS, -20);
  assert.equal(tone.chain[0].params.MIDDLE, 10);
  log.length = 0;
  const reused = await installCapture(ask, input, () => {});
  assert.deepEqual(reused, saved);
  assert.ok(!log.some(packet => [7, 8].includes(packet[1])));
  const ops = [];
  await verifyCapture(async packet => {
    ops.push(packet[1]);
    if (packet[1] === 0x1c) return Uint8Array.of(126, 28, 1, 12, 255, 0, 0, 0, 0, 1);
    if (packet[1] === 3) return Uint8Array.of(126, 3, 1);
    const reply = new Uint8Array(52);
    reply.set([126, 4, 1, 48, ops.length === 3 ? 0x48 : 0x3b, 127]);
    const view = new DataView(reply.buffer);
    view.setUint32(12, 0x01055052, true);
    view.setUint32(20, saved.model, true);
    view.setUint32(24, saved.checksum, true);
    return reply;
  }, saved);
  assert.deepEqual(ops, [28, 3, 4, 3, 4]);
});
