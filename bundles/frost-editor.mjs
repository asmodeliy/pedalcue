// The complete official Frost editor (effects, NAMs & IRs, presets, setlists) as an app screen.
import { toApp, fromPedal, pedalLost } from './frost-editor-shim.mjs';
import '../vendor/frost/web/app.js';

const $ = (id) => document.getElementById(id);
let connected = false;

window.addEventListener('message', ({ source, data }) => {
  if (source !== window.parent || data?.source !== 'gp5-app') return;
  if (data.type === 'midi') fromPedal(data.bytes);
  else if (data.type === 'init') {
    const skin = $('skin');
    skin.value = data.skin || 'frost';
    skin.dispatchEvent(new Event('change', { bubbles: true }));
    if (data.connected && !connected) setTimeout(() => $('connect').click(), 0);
    if (!data.connected && connected) pedalLost();
    connected = data.connected;
  }
});

toApp({ type: 'ready' });
