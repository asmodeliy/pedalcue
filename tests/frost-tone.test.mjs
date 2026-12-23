import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fakePedal } from './fake-pedal.mjs';

const require = createRequire(import.meta.url);
const FrostTone = require('../web/frost-tone.js');
const Practice = require('../web/practice.js');
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const catalog = read('../vendor/frost/web/effects.json');
const recipes = read('../web/tone-recipes.json').tones;
const factory = read('../vendor/frost/presets/factory.json').presets;

const make = (options) => {
  const pedal = fakePedal(catalog, options);
  return { pedal, live: FrostTone.editor(pedal.ask, catalog, { delay: async () => {} }) };
};

test('every library tone uses real knobs within range', () => {
  for (const tone of [...recipes, ...factory]) {
    assert.ok(tone.chain.length <= 9, tone.name);
    for (const block of tone.chain) {
      const params = catalog.effects[block.type].params;
      for (const [name, raw] of Object.entries(block.params)) {
        const param = params.find((p) => p.name === name);
        assert.ok(param && raw >= param.min && raw <= param.max, `${tone.name} ${name}=${raw}`);
      }
    }
  }
});

test('applying every tone leaves the pedal with exactly that chain', async () => {
  const { pedal, live } = make();
  for (const tone of [...recipes, ...factory]) {
    await live.applyTone(tone);
    const used = pedal.types.slice(0, tone.chain.length);
    assert.deepEqual(used, tone.chain.map((b) => b.type), tone.name);
    assert.ok(pedal.types.slice(tone.chain.length).every((t) => t === 255), tone.name);
    tone.chain.forEach((block, i) => {
      assert.equal(pedal.enabled[i], 1);
      catalog.effects[block.type].params.slice(0, 8).forEach((param, p) => {
        assert.equal(pedal.values[i][p], block.params[param.name] ?? param.initial, `${tone.name} ${param.name}`);
      });
    });
  }
  assert.equal(pedal.saved.size, 0, 'listening must not write to the pedal');
});

test('an effect the DSP cannot hold is reported', async () => {
  const { live } = make({ dspHeavy: [33] });
  await assert.rejects(live.setType(0, 33), /DSP/);
});

test('moving blocks swaps neighbours and stops at the ends', async () => {
  const { pedal, live } = make();
  await live.applyTone(recipes[1]);
  const chain = await live.chain();
  assert.equal(FrostTone.movedOrder(chain, 0, -1), null);
  assert.deepEqual(FrostTone.movedOrder(chain, 1, -1).slice(0, 3), [1, 0, 2]);
  assert.equal(FrostTone.movedOrder(chain, recipes[1].chain.length - 1, 1), null);
  await live.setOrder(FrostTone.movedOrder(chain, 1, 1));
  assert.deepEqual(pedal.order.slice(0, 3), [0, 2, 1]);
});

test('save waits for the pedal to finish writing', async () => {
  const { pedal, live } = make();
  await live.save(57, [...'Yellow'].map((c) => c.charCodeAt(0)));
  assert.equal(pedal.saved.get(57).name, 'Yellow');
  assert.equal(pedal.log.filter((m) => m[1] === 0x20 && m.length === 2).length, 3);
  await assert.rejects(live.save(60, []), /P01/);
});

test('solo boost raises the amp level, adds delay and restores both', async () => {
  const { pedal, live } = make();
  await live.applyTone({ chain: [{ type: 45, params: { LEVEL: 60 } }, { type: 3, params: {} }, { type: 19, params: {} }, { type: 17, params: {}, enabled: false }] });
  const level = catalog.effects[45].params.findIndex((p) => p.name === 'LEVEL');
  const memo = await live.soloOn(12);
  assert.equal(pedal.values[0][level], 71);
  assert.equal(pedal.enabled[3], 1);
  await live.soloOff(memo);
  assert.equal(pedal.values[0][level], 60);
  assert.equal(pedal.enabled[3], 0);
});

test('CTL is the channel 16 footswitch gesture', () => {
  const messages = FrostTone.ctlMessages();
  assert.equal(messages.length, 14);
  assert.deepEqual(messages[0], [0xbf, 16, 5]);
  assert.deepEqual(messages.slice(-2), [[0xbf, 28, 0], [0xbf, 29, 0]]);
});

test('practice cues, loop and speed ramp', () => {
  const cues = [{ time: 10, slot: 2 }, { time: 0, slot: 1 }];
  assert.equal(Practice.activeCue(cues, 5).slot, 1);
  assert.equal(Practice.activeCue(cues, 11).slot, 2);
  assert.equal(Practice.activeCue([], 3), null);
  assert.equal(Practice.loopJump({ a: 2, b: 6, on: true }, 6.1), 2);
  assert.equal(Practice.loopJump({ a: 2, b: 6, on: true }, 4), null);
  assert.equal(Practice.loopJump({ a: 2, b: 6, on: false }, 7), null);
  assert.equal(Practice.ramped(0.98), 1);
  assert.equal(Practice.clock(75), '1:15');
});

test('undo and redo restore knobs, order and a removed block', async () => {
  const { pedal, live } = make();
  await live.applyTone(recipes[1]);
  let clock = 0;
  const history = FrostTone.history({ now: () => clock });
  const gain = catalog.effects[61].params.findIndex((p) => p.name === 'GAIN');
  const before = pedal.values[2][gain];
  for (const value of [80, 90]) { await live.setParam(2, gain, value); history.push({ kind: 'param', slot: 2, index: gain, from: value === 80 ? before : 80, to: value }); }
  clock += 5000;
  const values = (await live.slot(1)).values;
  await live.setType(1, 255);
  history.push({ kind: 'type', slot: 1, from: { type: 9, enabled: true, values }, to: { type: 255, enabled: false, values: [] } });

  await history.undo(live);
  assert.equal(pedal.types[1], 9);
  assert.equal(pedal.enabled[1], 1);
  assert.deepEqual(pedal.values[1].slice(0, 4), values.slice(0, 4));
  await history.undo(live);
  assert.equal(pedal.values[2][gain], before, 'one drag undoes in one step');
  assert.equal(await history.undo(live), null);
  await history.redo(live);
  assert.equal(pedal.values[2][gain], 90);
  history.push({ kind: 'enabled', slot: 2, from: true, to: false });
  assert.equal(await history.redo(live), null, 'a new edit drops the redo list');
});

const versionReply = (text) => Uint8Array.from([0x7e, 0x1e, 1, ...Buffer.from(`FROST_FW:${text}\0`)]);

test('new drives are offered only to firmware that has them', () => {
  const version = (text) => FrostTone.firmwareVersion(versionReply(text));
  assert.equal(version('1.0.0-beta.4'), '1.0.0-beta.4');
  assert.equal(FrostTone.firmwareVersion(null), '');
  for (const type of [68, 69, 70]) {
    assert.equal(catalog.effects[type].category, 0);
    for (const old of ['', '0.9.0', '1.0.0-beta.1', '1.0.0-beta.3']) assert.equal(FrostTone.supports(type, old), false, old);
    for (const fresh of ['1.0.0-beta.4', '1.0.0-beta.12', '1.0.0', '1.1.0']) assert.equal(FrostTone.supports(type, fresh), true, fresh);
  }
  assert.equal(FrostTone.supports(62, ''), true);
});

test('replaying the same NAM chain sends no edits, comparing models changes only MODEL', async () => {
  const { live, pedal } = make();
  const tone = { chain: [{ type: 33, params: { MODEL: 1, LEVEL: 55 } }, { type: 3, cab: 9 }] };
  await live.applyTone(tone);
  assert.equal((await live.cab(1)).number, 9);
  pedal.log.length = 0;
  const edits = () => pedal.log.filter(p => [0x15,0x16,0x17,0x1a,0x1f,0x20].includes(p[1]));
  await live.applyTone(tone);
  assert.deepEqual(edits(), []);
  await assert.rejects(live.applyTone({ chain: [{ type: 33 }, { type: 33 }] }), /NAM/);
  tone.chain[0].params.MODEL = 2;
  await live.applyTone(tone);
  assert.deepEqual(edits(), [[126, 21, 0, 0, 2, 0]]);
});

test('NAM solo uses the quadratic level law and keeps muted patches silent', async () => {
  const { live, pedal } = make();
  pedal.setType(0, 33);
  pedal.enabled[0] = 1;
  for (const level of [12, 24, 50, 70, 98]) {
    pedal.values[0][2] = level;
    const memo = await live.soloOn();
    const db = 40 * Math.log10(pedal.values[0][2] / level);
    assert.ok(db > 0 && db <= 3);
    await live.soloOff(memo);
    assert.equal(pedal.values[0][2], level);
  }
  pedal.values[0][2] = 0;
  await assert.rejects(live.soloOn(), /레벨/);
  assert.equal(pedal.values[0][2], 0);
});

test('a NAM voicing is a single undoable edit and preserves model, gain and level', async () => {
  const { live, pedal } = make();
  pedal.setType(0, 33);
  pedal.values[0].splice(0, 6, 3, 25, 56, 10, -5, 20);
  const history = FrostTone.history();
  const target = [-10, -25, -10];
  history.push(await live.namEq(0, target, [10, -5, 20]));
  assert.deepEqual(pedal.values[0].slice(0, 6), [3, 25, 56, ...target]);
  await history.undo(live);
  assert.deepEqual(pedal.values[0].slice(0, 6), [3, 25, 56, 10, -5, 20]);
  await assert.rejects(live.namEq(0, target, [0, 0, 0]), /바뀌었습니다/);
  await history.redo(live);
  assert.deepEqual(pedal.values[0].slice(3, 6), target);
});

test('NAM trims preserve custom bands, limit cuts to the EQ range and write one knob', async () => {
  const { live, pedal } = make();
  pedal.setType(0, 33);
  const eq = [15, 25, -115];
  pedal.values[0].splice(0, 6, 3, 25, 56, ...eq);
  const history = FrostTone.history();
  const bass = FrostTone.trimNamBand(eq, 0, catalog);
  history.push(await live.namEq(0, bass, eq, 3));
  assert.deepEqual(pedal.values[0].slice(0, 6), [3, 25, 56, 5, 25, -115]);
  assert.deepEqual(pedal.log.filter(p => p[1] === 21), [[126, 21, 0, 3, 5, 0]]);
  await history.undo(live);
  assert.deepEqual(pedal.values[0].slice(3, 6), eq);
  const treble = FrostTone.trimNamBand(eq, 2, catalog);
  assert.deepEqual(treble, [15, 25, -120]);
  assert.deepEqual(FrostTone.trimNamBand(treble, 2, catalog), treble);
});

test('stale NAM edits and undo never overwrite a different model or changed EQ', async () => {
  const { live, pedal } = make();
  pedal.setType(0, 33);
  const history = FrostTone.history();
  const eq = [0, 0, 0], cut = [-10, 0, 0];
  await assert.rejects(live.namEq(0, cut, eq, 4), /바뀌었습니다/);
  history.push(await live.namEq(0, cut, eq, 0));
  pedal.values[0][0] = 2;
  await assert.rejects(history.undo(live), /바뀌었습니다/);
  pedal.values[0][0] = 0;
  pedal.values[0][4] = 20;
  await assert.rejects(history.undo(live), /바뀌었습니다/);
  assert.deepEqual(pedal.values[0].slice(3, 6), [-10, 20, 0]);
  assert.equal(history.size().undo, 1);
});
