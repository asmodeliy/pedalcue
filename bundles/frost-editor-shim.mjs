// Loaded before the official Frost editor inside the app. The editor talks Web MIDI to a
// pedal; here its messages go to the app, which sends them over its own USB or Bluetooth
// connection through the same request queue as the app's screens.
const native = window.GP5Native || null;
try { localStorage.setItem('frost.lang', 'en'); } catch {}
export const toApp = (message) => window.parent.postMessage({ source: 'frost-editor', ...message }, '*');

const port = (type) => ({ id: `app-${type}`, name: 'GP-5', type, state: 'connected', onmidimessage: null, open: async () => {} });
const input = port('input');
const output = Object.assign(port('output'), { send: (bytes) => toApp({ type: 'midi', bytes: Array.from(bytes) }) });
const access = { inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]]), onstatechange: null };
Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => access });

export const fromPedal = (bytes) => input.onmidimessage?.({ data: Uint8Array.from(bytes) });
export function pedalLost() {
  access.onstatechange?.({ port: { ...output, state: 'disconnected' } });
}

// file:// pages cannot fetch their neighbours: read bundled files through the app.
const fetchFile = window.fetch.bind(window);
window.fetch = (url, options) => {
  const body = typeof url === 'string' && /^(effects\.json|firmware\/manifest\.json)$/.test(url) ? native?.readAsset?.(url) : '';
  return body ? Promise.resolve(new Response(body, { headers: { 'Content-Type': 'application/json' } })) : fetchFile(url, options);
};

// NAM conversion: a module worker cannot start from an asset, so run the bundled copy.
let workerSource = native?.readAsset?.('editor-convert-worker.js') || '';
if (!workerSource) fetchFile('editor-convert-worker.js').then((r) => r.text()).then((text) => { workerSource = text; }).catch(() => {});
const PageWorker = window.Worker;
window.Worker = function worker(url, options) {
  if (!String(url).includes('convert_worker')) return new PageWorker(url, options);
  return new PageWorker(URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' })));
};

// Android's WebView ignores download links: hand the file to the app's save dialog.
document.addEventListener('click', (event) => {
  const link = event.target.closest?.('a[download]') || (event.target.matches?.('a[download]') ? event.target : null);
  if (!link || !native?.saveBase64File) return;
  event.preventDefault();
  fetchFile(link.href).then((r) => r.arrayBuffer()).then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    native.saveBase64File(link.download, btoa(text));
  });
}, true);
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function patched() {
  if (this.download && !this.isConnected && native?.saveBase64File) {
    document.body.append(this);
    click.call(this);
    this.remove();
    return;
  }
  click.call(this);
};
