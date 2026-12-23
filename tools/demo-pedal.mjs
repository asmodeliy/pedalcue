// A GP-5 running the open firmware, simulated in the page, so the app can be tried without a pedal.
// It stands in for the Android bridge (window.GP5Native) and answers the same SysEx the pedal would.
import { fakePedal } from '../tests/fake-pedal.mjs';
import effects from '../vendor/frost/web/effects.json';
import factory from '../vendor/frost/presets/factory.json';
import { buildSysex, parseSysex } from '../vendor/frost/web/pedal.js';

const language = new URLSearchParams(location.search).get('lang');
if (language) localStorage.setItem('gp5_lang', language);

const pedal = fakePedal(effects);
const device = { id: 1, index: 0, name: 'ron-p5 GP-5', inputs: 1, outputs: 1 };
const live = { patch: 45, label: ['', ''], tuner: false, bypass: false, volume: 72, backing: 64, startedAt: Date.now() };
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const emit = (type, payload) => window.__gp5NativeEvent(type, payload);

function load(patch) {
  const { chain } = factory.presets[patch % factory.presets.length];
  pedal.types.forEach((_, slot) => {
    const block = chain[slot];
    pedal.setType(slot, block?.type ?? 255);
    if (!block) return;
    pedal.enabled[slot] = 1;
    effects.effects[block.type].params.forEach((param, i) => {
      if (param.name in block.params) pedal.values[slot][i] = block.params[param.name];
    });
  });
  live.patch = patch;
}

// The project page shows the app in a frame, with what reaches the pedal next to it.
const READS = [0x05, 0x0d, 0x14, 0x18, 0x19, 0x1b, 0x1c, 0x1e, 0x21, 0x2a];
function report(bytes, command) {
  if (parent === window || READS.includes(command)) return;
  const { patch, label, tuner, bypass, volume } = live;
  parent.postMessage({ bytes: [...bytes], command, pedal: { patch, label, tuner, bypass, volume } }, location.origin);
}

// The tuner needle settles on A2, as a string being tuned would.
function pitch() {
  const seconds = (Date.now() - live.startedAt) / 1000;
  return Math.round(-18 * Math.exp(-seconds / 1.4));
}

function answer(payload) {
  const [, command, a] = payload;
  if (command === 0x25 && payload.length === 2) return [0x7e, 0x25, 1, 0x52, 0x50, 0x35, 1];
  if (command === 0x25) {
    const [songLength, partLength] = payload.slice(3, 5);
    const text = String.fromCharCode(...payload.slice(5));
    live.label = [text.slice(0, songLength), text.slice(songLength, songLength + partLength)]
      .map((part) => part.toUpperCase().replace(/[^ -Z]/g, '-')); // the pedal's screen font
    load(a);
    return [0x7e, 0x25, 1, a];
  }
  if (command === 0x1c) {
    const status = [0x7e, 0x1c, 1, live.patch, 255, 0, 0, Number(live.bypass), live.volume, 1];
    if (payload.length === 2) return status;
    const [note, cents] = live.tuner ? [45, pitch()] : [255, 0];
    return [...status, Number(live.tuner) | 4, note, cents + 64, 40, live.backing, 58];
  }
  if (command === 0x2a) return [0x7e, 0x2a, 1, live.patch, ...live.label.map((s) => s.length), ...live.label.flatMap(ascii)];
  if (command === 0x29) { live.backing = a; return [0x7e, 0x29, 1, a]; }
  if (command === 0x1e) return [0x7e, 0x1e, 1, ...ascii('FROST_FW:1.0.0'), 0];
  if (command === 0x21) return [0x7e, 0x21, 1, 1, 1, 0, ...Array(26).fill(0)];
  return pedal.reply(payload);
}

function controlChange(cc, value) {
  if (cc === 7) live.volume = Math.round(value * 100 / 127);
  if (cc === 90) live.bypass = value === 0;
  if (cc === 86) { live.tuner = value > 0; live.startedAt = Date.now(); }
}

window.GP5Native = {
  onDeckReady: () => setTimeout(() => emit('usb_devices', { host: true, midi: true, devices: [device] }), 300),
  scanUsbMidi: () => emit('usb_devices', { host: true, midi: true, devices: [device] }),
  connectUsbById: () => setTimeout(() => emit('usb_ready', device), 200),
  disconnectUsbMidi: () => emit('usb_disconnected', {}),
  hasBlePermissions: () => true,
  getAutoReconnect: () => true,
  sendUsbHex(hex) {
    const bytes = Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16));
    if (bytes[0] === 0xb0) { controlChange(bytes[1], bytes[2]); report(bytes, `cc${bytes[1]}`); return true; }
    const payload = parseSysex(bytes);
    const reply = payload && answer([...payload]);
    if (payload) report(bytes, payload[1]);
    if (!reply) return true;
    const out = [...buildSysex(Uint8Array.from(reply))].map((b) => b.toString(16).padStart(2, '0')).join('');
    setTimeout(() => emit('usb_rx', { hex: out }), 12);
    return true;
  },
};
load(live.patch);
