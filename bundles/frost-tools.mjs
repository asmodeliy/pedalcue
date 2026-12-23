// The official Frost looper and footswitch-controller screens, running inside the app.
// This page lives in its own frame (Frost's stylesheets would restyle the app). It talks to
// the app with postMessage and fills in what Android's WebView lacks: Web MIDI, file saving
// and loading the audio worklet from the APK.
import { LooperView } from '../vendor/frost/web/looper_view.js';
import { ControllerView } from '../vendor/frost/web/controller_view.js';
import { midiAssembler } from './midi-assemble.mjs';

const native = window.GP5Native || null;
const toApp = (message) => window.parent.postMessage({ source: 'frost-tools', ...message }, '*');
const asset = (name) => native?.readAsset?.(name) || '';
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (text) => Uint8Array.from(text.match(/../g) || [], (h) => parseInt(h, 16));

// file:// pages cannot fetch their neighbours: read bundled files through the app.
const fetchFile = window.fetch.bind(window);
window.fetch = (url, options) => {
  const body = typeof url === 'string' && url === 'effects.json' ? asset(url) : '';
  return body ? Promise.resolve(new Response(body, { headers: { 'Content-Type': 'application/json' } })) : fetchFile(url, options);
};

if (window.AudioWorklet) {
  const addModule = window.AudioWorklet.prototype.addModule;
  window.AudioWorklet.prototype.addModule = function patched(url, options) {
    const code = String(url).includes('looper_worklet') ? asset('looper-worklet.js') : '';
    const source = code ? URL.createObjectURL(new Blob([code], { type: 'text/javascript' })) : url;
    return addModule.call(this, source, options);
  };
}

// Looper exports are <a download> links, which a WebView ignores.
document.addEventListener('click', (event) => {
  const link = event.target.closest?.('a[download]');
  if (!link || !native?.saveBase64File) return;
  event.preventDefault();
  const name = link.download;
  fetchFile(link.href).then((r) => r.blob()).then((blob) => {
    const reader = new FileReader();
    reader.onload = () => native.saveBase64File(name, String(reader.result).split(',')[1]);
    reader.readAsDataURL(blob);
  });
}, true);

// Web MIDI over the Android MIDI service, for the footswitch controller only (the app owns the GP-5).
const CONTROLLER = /foot\s*ctrl|chocolate|sinco|m-?vave/i;
const waiting = new Map();
const ports = new Map();
let access = null;

function onNativeMidi({ kind, id, data, ok }) {
  if (kind === 'open') { waiting.get(id)?.(!!ok); waiting.delete(id); }
  else if (kind === 'data') ports.get(id)?.feed(unhex(data || ''));
  else if (kind === 'removed' && ports.has(id)) {
    const { input } = ports.get(id);
    ports.delete(id);
    access?.inputs.delete(input.id);
    access?.outputs.delete(input.id);
    access?.onstatechange?.({ port: { id: input.id, state: 'disconnected' } });
  }
}

if (native?.midiList) {
  navigator.requestMIDIAccess = async () => {
    access = access || { inputs: new Map(), outputs: new Map(), onstatechange: null };
    const devices = JSON.parse(native.midiList() || '[]').filter((d) => CONTROLLER.test(d.name) && d.inputs && d.outputs);
    for (const device of devices) {
      if (ports.has(device.id)) continue;
      const opened = new Promise((resolve) => {
        waiting.set(device.id, resolve);
        setTimeout(() => resolve(false), 4000);
      });
      native.midiOpen(device.id);
      if (!await opened) continue;
      const key = String(device.id);
      const input = { id: key, name: device.name, state: 'connected', onmidimessage: null };
      const output = { id: key, name: device.name, state: 'connected', send: (bytes) => native.midiSend(device.id, hex(bytes)) };
      ports.set(device.id, { input, feed: midiAssembler((message) => input.onmidimessage?.({ data: message })) });
      access.inputs.set(key, input);
      access.outputs.set(key, output);
    }
    return access;
  };
}

const state = { presets: {}, connected: false };
const toast = (text) => toApp({ type: 'toast', text });
const gp5Out = { send: (bytes) => toApp({ type: 'gp5-midi', bytes: Array.from(bytes) }) };
let ledReply = null;
// The app owns the pedal link, so it reads the footswitch light for this page.
const ledColours = () => (state.connected ? new Promise((resolve) => {
  ledReply = resolve;
  toApp({ type: 'led' });
  setTimeout(() => resolve(null), 20000);
}) : Promise.resolve(null));

let controller = null;
const looper = new LooperView(document.getElementById('looper'), {
  midiOut: () => controller?.gp5() || null,
  toast,
  findController: async () => { await controller?.find(); looper.render(); },
  controllerReady: () => !!controller?.records,
  feet: () => controller?.feet() || null,
});
controller = new ControllerView(document.getElementById('controller'), {
  loop: { mode: () => looper.mode, running: () => looper.running, toggle: () => looper.toggleMode(), press: (sw) => looper.press(sw), release: (sw) => looper.release(sw), foot: (sw, down) => looper.foot(sw, down) },
  presets: () => state.presets,
  chain: () => null,
  gp5Out: () => (state.connected ? gp5Out : null),
  toast,
  ask: async (title, text) => window.confirm(`${title}\n\n${text || ''}`),
  ledColours,
});

function show(view) {
  document.body.dataset.view = view === 'controller' ? 'controller' : 'looper';
}

window.addEventListener('message', ({ source, data }) => {
  if (source !== window.parent || data?.source !== 'gp5-app') return;
  if (data.type === 'init') {
    state.presets = data.presets;
    state.connected = data.connected;
    window.dispatchEvent(new Event('frost:status')); // the controller screen re-reads the pedal state
  }
  else if (data.type === 'view') show(data.view);
  else if (data.type === 'native-midi') onNativeMidi(data.event);
  else if (data.type === 'led-state') ledReply?.(data.value);
});

const report = document.getElementById('diag-open-controller');
if (report) report.onclick = () => toApp({ type: 'diagnostic' });

show(location.hash.slice(1));
toApp({ type: 'ready' });
