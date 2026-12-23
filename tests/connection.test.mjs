import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = name => readFileSync(new URL('../web/' + name, import.meta.url), 'utf8');
const app = ['state', 'sysex', 'commands', 'incoming', 'stage-view', 'live-gain', 'setlist-editor', 'native-events', 'app']
  .map((name) => source(`${name}.js`)).join('\n').replace(/^init\(\);/m, '');
function stage() {
  const timers = new Map(), sent = [], recalls = [];
  let id = 0, retries = 0;
  const native = { getAutoReconnect: () => true, retryBleMidiProtocol: () => retries++ };
  const el = { classList: { toggle() {}, remove() {} }, setAttribute() {} };
  const api = runInNewContext(source('frost-midi.js') + '\n' + app + `
    renderDeck = updateConnHeader = toggleBlock = toast = () => {};
    afterRecallGain = (num, requested) => record(num, requested);
    sendFrost = payload => transmit(Array.from(payload));
    sendMidiCC = (cc, val) => transmit([cc, val]);
    Object.assign(state, { protocol: 'frost', mode: 'ble', currentPatch: 4, confirmedPatch: 4 });
    function reply(...data) {
      handleFrostFrame(hexStringToBytes(buildGp5Sysex(bytesToHex([1, 0, data.length, ...data])).slice(4)));
    }
    ({ state, reply, selectPatch, gainUi, watchStage, resumeStageWatch, toggleSoloMacro, resetDeviceProtocol, syncAfterConnect })
  `, {
    document: { getElementById: () => el, querySelector: () => null },
    window: { GP5Native: native },
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id; },
    clearTimeout(key) { timers.delete(key); },
    record(num, requested) { recalls.push([num, requested]); },
    transmit(payload) { sent.push([...payload]); return !native.refuse; },
  });
  function fire(delay) {
    const timer = [...timers.entries()].find(([, t]) => t.ms === delay);
    assert.ok(timer, 'expected timer at ' + delay + ' ms');
    timers.delete(timer[0]);
    timer[1].fn();
  }
  return { ...api, native, sent, recalls, fire, timers, retries: () => retries };
}

test('lost preset ACK reads back the pedal once and cancels pending gain', () => {
  const s = stage();
  s.gainUi.sendTimer = 99;
  s.timers.set(99, { fn: assert.fail, ms: 20 });
  s.selectPatch(8);
  assert.equal(s.timers.has(99), false);
  assert.equal(s.state.confirmedPatch, 4);
  s.fire(1100);
  s.reply(126, 28, 1, 8, 255, 0, 0, 0, 70, 1);
  assert.equal(s.state.confirmedPatch, 8);
  assert.equal(s.state.recallStatus, 'idle');
  assert.deepEqual(s.sent.map(p => p[1]), [37, 28]);
});

test('stale ACK cannot displace the latest queued preset', () => {
  const s = stage();
  s.selectPatch(6);
  s.selectPatch(7);
  s.selectPatch(8);
  s.fire(1100);
  s.reply(126, 37, 1, 6);
  assert.deepEqual(s.sent.map(p => p[2]), [6, 8]);
  s.reply(126, 37, 1, 8);
  s.fire(75);
  s.reply(126, 28, 1, 8, 255, 0, 0, 0, 90, 1);
  assert.equal(s.state.confirmedPatch, 8);
  s.resetDeviceProtocol();
  assert.equal(s.state.confirmedPatch, null);
  assert.ok(![...s.timers.values()].some(t => t.ms === 6000));
});

test('silent BLE link only retries after three misses and when enabled', () => {
  for (const enabled of [true, false]) {
    const s = stage();
    s.native.getAutoReconnect = () => enabled;
    s.watchStage();
    s.fire(6000);
    s.fire(1800);
    s.fire(1800);
    assert.equal(s.retries(), 0);
    assert.equal(s.state.linkDelayed, true);
    s.fire(1800);
    assert.equal(s.retries(), Number(enabled));
    assert.deepEqual(s.sent, Array(3).fill([126, 28]));
  }
});

test('stock solo keeps mute and limits low-level boosts', () => {
  for (const [before, after] of [[0, 0], [10, 12], [70, 82]]) {
    const s = stage();
    Object.assign(s.state, { protocol: 'stock', patchVolume: before });
    s.toggleSoloMacro();
    s.toggleSoloMacro();
    assert.deepEqual(s.sent, [[7, after], [7, before]]);
  }
});

test('reconnect and physical patch changes read gain without reapplying it', () => {
  const s = stage();
  s.selectPatch(7);
  s.resetDeviceProtocol();
  s.state.protocol = 'frost';
  s.syncAfterConnect();
  assert.deepEqual(s.sent.map(p => p[1]), [37, 28]);
  for (const patch of [7, 8]) {
    s.reply(126, 28, 1, patch, 255, 0, 0, 0, 90, 1);
    s.fire(150);
  }
  s.selectPatch(7);
  s.reply(126, 37, 1, 7);
  s.fire(75);
  s.reply(126, 28, 1, 7, 255, 0, 0, 0, 90, 1);
  s.fire(150);
  assert.deepEqual(s.recalls, [[7, false], [8, false], [7, true]]);
});

test('wake from sleep starts a fresh status check even if GATT refuses writes', () => {
  const s = stage();
  s.native.refuse = true;
  s.watchStage();
  s.fire(6000);
  s.fire(1800);
  s.fire(1800);
  s.resumeStageWatch();
  s.fire(150);
  assert.equal(s.retries(), 0);
  s.fire(1800);
  s.fire(1800);
  s.fire(1800);
  assert.equal(s.retries(), 1);
});

test('explicit offline selection is applied only once on reconnect', () => {
  const s = stage();
  s.resetDeviceProtocol();
  s.selectPatch(5);
  s.selectPatch(6);
  s.state.protocol = 'frost';
  s.syncAfterConnect();
  assert.deepEqual(s.sent, [[126, 37, 6, 0, 0]]);
  assert.equal(s.state.pendingPatch, null);
});

test('late live reports cannot confirm or cancel a preset in flight',()=>{
  const s=stage();
  s.selectPatch(7);
  s.reply(126,37,1,7);
  s.reply(126,28,1,7,127,128,255,64,40,100,67);
  s.reply(126,28,1,7,255,0,0,0,127,1,128,255,64,40,100,67);
  assert.equal(s.state.confirmedPatch,4);
  s.fire(75);
  s.reply(126,28,1,7,255,0,0,0,127,1);
  assert.equal(s.state.confirmedPatch,7);
  s.reply(126,28,1,9,127,136,255,64,40,100,67);
  assert.equal(s.state.confirmedPatch,9);
});

test('offstage polling is dormant until the stage reopens',()=>{
  const s=stage();
  s.watchStage();
  s.state.view='settings';
  s.fire(6000);
  assert.equal(s.timers.size,0);
  s.reply(126,28,1,4,255,0,0,0,127,1);
  assert.equal(s.timers.size,0);
  s.state.view='setlist';
  s.resumeStageWatch();
  s.fire(150);
  assert.deepEqual(s.sent,[[126,28]]);
});
