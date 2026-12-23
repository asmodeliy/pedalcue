import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../web/gain-tool.js', import.meta.url), 'utf8');
const gain = runInNewContext(`${source}\nFrostGain`);
const effects = JSON.parse(readFileSync(new URL('../vendor/frost/web/effects.json', import.meta.url), 'utf8')).effects;

function chainReply(types, order, enabled) {
  return Uint8Array.from([0x7e, 0x18, 1, ...types, ...order, ...enabled, 0, 0, 0, 0, 1, 0, 0]);
}

test('catalog matches the firmware control tables', () => {
  Object.entries(effects).forEach(([key, effect]) => {
    const type = Number(key);
    const info = gain.describe(type);
    if (!info) return;
    const param = effect.params[info.gain];
    assert.ok(param, `${effect.name} has a gain control`);
    assert.match(param.name, /GAIN|DRIVE|DIST|FUZZ|SUSTAIN|BOOST/, effect.name);
    assert.equal(param.min, info.min, effect.name);
    assert.equal(param.max, info.max, effect.name);
    assert.equal(param.scale, info.scale, effect.name);
    if (info.level >= 0) assert.ok(effect.params[info.level], `${effect.name} level`);
  });
  [33, 45, 46, 47, 48, 49, 50, 51, 61].forEach((type) => assert.equal(gain.describe(type).kind, 'amp'));
});

test('chain parsing and stage order: amp first, then drive in signal order', () => {
  const types = [32, 4, 33, 255, 14, 255, 255, 255, 255];
  const order = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const chain = gain.parseChain(chainReply(types, order, types.map((t) => (t === 255 ? 0 : 1))));
  assert.equal(chain.count, 9);
  const stages = gain.stages(chain);
  assert.deepEqual([...stages.map((s) => s.slot)], [2, 1, 4]);
  assert.equal(stages[0].name, 'NAM FCM CAPTURE');
  assert.equal(stages[0].gain, 1);
  assert.equal(gain.parseChain(Uint8Array.from([0x7e, 0x18, 0])), null);
});

test('set-parameter frame encodes signed 16-bit little endian', () => {
  assert.deepEqual([...gain.setParam(2, 1, 60)], [0x7e, 0x15, 2, 1, 60, 0]);
  assert.deepEqual([...gain.setParam(2, 1, -30)], [0x7e, 0x15, 2, 1, 0xe2, 0xff]);
  const reply = new Uint8Array(24);
  reply.set([0x7e, 0x14, 1, 2, 33, 1, 2, 7]);
  reply.set([0xe2, 0xff, 0x3c, 0x00], 8 + 2 * 0);
  const slot = gain.parseSlot(reply);
  assert.deepEqual([...slot.values.slice(0, 2)], [-30, 60]);
  assert.equal(slot.type, 33);
});

test('clamp keeps values inside the control range and formats dB', () => {
  const nam = gain.describe(33);
  assert.equal(gain.clamp(nam, 999), 120);
  assert.equal(gain.clamp(nam, -999), -120);
  assert.equal(gain.format(nam, 35), '+3.5 dB');
  assert.equal(gain.format(gain.describe(50), 70), '70');
});

test('save frame carries the preset index and ASCII label', () => {
  assert.deepEqual([...gain.save(57, [65, 66])], [0x7e, 0x20, 57, 65, 66]);
  assert.ok(gain.acknowledged(Uint8Array.from([0x7e, 0x20, 1]), 0x20));
  assert.ok(!gain.acknowledged(Uint8Array.from([0x7e, 0x20, 0]), 0x20));
});

test('auto gain requires the same block and NAM model with a valid value', () => {
  const stage = { ...gain.describe(33), slot: 2, model: 4 };
  const saved = { type: 33, slot: 2, index: 1, model: 4, raw: -15 };
  assert.equal(gain.matchesOverride(saved, stage), true);
  for (const changed of [{ type: 45 }, { slot: 1 }, { model: 3 }, { index: 0 }, { raw: 121 }, { raw: null }]) {
    assert.equal(gain.matchesOverride({ ...saved, ...changed }, stage), false);
  }
  assert.equal(gain.matchesOverride({ type: 33, index: 1, raw: 90 }, stage), false);
  assert.equal(gain.matchesOverride(undefined, stage), false);
});
