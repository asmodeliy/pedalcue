'use strict';

// Looper and footswitch screens (frost-tools.html in a frame), diagnostic report and colour theme.
// Which NAM conversion to run (Settings → Tools and display). The more accurate one is the default.
function namPrecise() {
  try { return localStorage.getItem('gp5_nam_quality') !== 'quick'; } catch { return true; }
}

(() => {
  const frame = $('frost-frame');
  let ready = false;
  let view = 'looper';
  let report = '';

  const connected = () => state.protocol === 'frost' && state.instrument === 'guitar' && state.mode !== 'none';
  const post = (message) => frame.contentWindow?.postMessage({ source: 'gp5-app', ...message }, '*');

  function init() {
    const presets = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [i, { name: patchName(i) }]));
    post({ type: 'init', presets, connected: connected() });
  }

  function openTools(next) {
    view = next;
    $('frost-title').textContent = next === 'looper' ? '루퍼 · 드럼' : '풋스위치 설정';
    if (!frame.getAttribute('src')) frame.setAttribute('src', `frost-tools.html#${next}`);
    else if (ready) { init(); post({ type: 'view', view: next }); }
    $('frost-modal').showModal();
  }

  // Footswitch light colours as the pedal's global settings store them (choice + 1, 0 = default).
  async function readLight() {
    let value = null;
    try {
      const files = new FrostStorageLib.PedalFiles(FrostUi.ask);
      const who = await files.who();
      const group = await new FrostStorageLib.Store(files, who.storage).readGroup('glb', 0);
      value = { on: group?.[24] ? group[24] - 1 : 0, off: group?.[25] ? group[25] - 1 : 0 };
    } catch {}
    post({ type: 'led-state', value });
  }

  window.addEventListener('message', ({ source, data }) => {
    if (source !== frame.contentWindow || data?.source !== 'frost-tools') return;
    if (data.type === 'ready') { ready = true; init(); post({ type: 'view', view }); }
    else if (data.type === 'toast') toast(data.text);
    else if (data.type === 'led') readLight();
    else if (data.type === 'diagnostic') { $('frost-modal').close(); $('btn-diagnostic').click(); }
    else if (data.type === 'gp5-midi' && connected()) {
      sendRawPacket(bytesToHex(state.mode === 'ble' ? [0x80, 0x80, ...data.bytes] : data.bytes));
    }
  });

  const nativeEvent = window.__gp5NativeEvent;
  window.__gp5NativeEvent = (type, payload) => {
    if (type === 'midi_ext') post({ type: 'native-midi', event: payload });
    else nativeEvent?.(type, payload);
  };

  async function readReport() {
    $('diag-read').disabled = true;
    $('diag-save').disabled = true;
    $('diag-text').textContent = '페달에서 읽는 중…';
    try {
      const pedal = connected() ? { ask: async (q) => { const r = await FrostUi.ask(Array.from(q)); return r && Uint8Array.from(r); } } : null;
      const result = await FrostStorageLib.collect({ pedal: () => pedal, mode: () => state.mode }, $('diag-note').value);
      result.app = { protocol: state.protocol, instrument: state.instrument };
      report = JSON.stringify(result, null, 2);
      $('diag-text').textContent = report;
      $('diag-save').disabled = false;
    } catch (err) {
      $('diag-text').textContent = `진단 실패: ${err.message}`;
    } finally {
      $('diag-read').disabled = false;
    }
  }

  function saveReport() {
    const name = `gp5-diagnostic-${new Date().toISOString().slice(0, 10)}.json`;
    if (window.GP5Native?.saveTextFile) window.GP5Native.saveTextFile(name, report);
    else navigator.clipboard?.writeText(report).then(() => toast('복사했습니다.'));
  }

  function theme(value) {
    const root = document.documentElement.dataset;
    const painted = value === 'color' || value === 'colordark';
    if (value) root.theme = value;
    else delete root.theme;
    // The attributes the Frost drawings read: skin colours, painted pedals and their dark floor.
    if (painted) root.gear = 'color'; else delete root.gear;
    if (value === 'colordark') root.palette = 'dark'; else delete root.palette;
    root.skin = painted ? 'color' : value || 'frost';
    try { localStorage.setItem('gp5_theme', value); } catch {}
  }

  let saved = '';
  try { saved = localStorage.getItem('gp5_theme') || ''; } catch {}
  $('theme-select').value = saved;
  theme($('theme-select').value);
  $('theme-select').addEventListener('change', () => theme($('theme-select').value));

  $('btn-looper').addEventListener('click', () => openTools('looper'));
  $('btn-footswitch').addEventListener('click', () => openTools('controller'));
  $('btn-close-frost').addEventListener('click', () => $('frost-modal').close());

  $('nam-quality').value = namPrecise() ? 'precise' : 'quick';
  $('nam-quality').addEventListener('change', () => {
    try { localStorage.setItem('gp5_nam_quality', $('nam-quality').value); } catch {}
  });

  // The full Frost editor in a frame. It speaks the pedal's SysEx; each request goes through
  // the app's own queue, so it works over USB and Bluetooth alike.
  const editor = $('editor-frame');
  const toEditor = (message) => editor.contentWindow?.postMessage({ source: 'gp5-app', ...message }, '*');
  let editorReady = false;
  const editorInit = () => toEditor({
    type: 'init', connected: connected(),
    skin: document.documentElement.dataset.theme || 'frost',
  });

  async function relay(bytes) {
    if (!connected()) return;
    if (bytes[0] !== 0xf0) { sendRawPacket(bytesToHex(state.mode === 'ble' ? [0x80, 0x80, ...bytes] : bytes)); return; }
    const payload = FrostStorageLib.parseSysex(bytes);
    if (!payload) return;
    try {
      const reply = await window.frostUi.ask(Array.from(payload));
      if (reply) toEditor({ type: 'midi', bytes: Array.from(FrostStorageLib.buildSysex(reply)) });
    } catch (err) { toast(err.message); }
  }

  window.addEventListener('message', ({ source, data }) => {
    if (source !== editor.contentWindow || data?.source !== 'frost-editor') return;
    if (data.type === 'ready') { editorReady = true; editorInit(); }
    else if (data.type === 'midi') relay(data.bytes);
  });
  $('btn-editor').addEventListener('click', () => {
    if (!editor.getAttribute('src')) editor.setAttribute('src', 'frost-editor.html');
    else if (editorReady) editorInit();
    $('editor-modal').showModal();
  });
  $('btn-close-editor').addEventListener('click', () => {
    $('editor-modal').close();
    window.frostUi?.refresh();
  });
  $('btn-diagnostic').addEventListener('click', () => { $('diag-modal').showModal(); readReport(); });
  $('btn-close-diag').addEventListener('click', () => $('diag-modal').close());
  $('diag-read').addEventListener('click', readReport);
  $('diag-save').addEventListener('click', saveReport);
})();
