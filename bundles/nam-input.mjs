// Only a numeric id crosses the native bridge for pasted links, never a user-supplied URL.
export function catalogInput(value) {
  const text = value.trim();
  if (!text) return null;
  if (!/(:\/\/|^www\.|tone3000\.com\/)/i.test(text)) {
    return text.length <= 160 ? { keywords: text, toneId: 0 } : null;
  }
  let url;
  try { url = new URL(/^https?:/i.test(text) ? text : 'https://' + text); }
  catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['tone3000.com', 'www.tone3000.com'].includes(url.hostname)) return null;
  const toneId = Number(/^\/tones\/(?:[^/]+-)?(\d+)\/?$/.exec(url.pathname)?.[1]);
  return Number.isSafeInteger(toneId) && toneId > 0 ? { keywords: '', toneId } : null;
}

// Bound dimensions before the WaveNet loader allocates arrays from a downloaded file.
export function parseCapture(bytes) {
  if (!bytes.length || bytes.length > 16 * 1024 * 1024) throw new Error('Invalid NAM file size');
  const nam = JSON.parse(new TextDecoder().decode(bytes));
  const subs = nam.architecture === 'SlimmableContainer' ? nam.config.submodels : null;
  const model = subs ? (subs.find(s => s.max_value > 1) || subs.at(-1)).model : nam;
  const layers = model.config?.layers;
  const layer = layers?.[0];
  const bounded = (n, limit) => Number.isInteger(n) && n > 0 && n <= limit;
  const activation = [layer?.activation].flat();
  const rate = Number(model.sample_rate || nam.sample_rate || 48000);
  if ((model.architecture && model.architecture !== 'WaveNet') || ![44100, 48000, 96000].includes(rate)
      || layers?.length !== 1 || !bounded(layer.channels, 64) || !bounded(layer.head?.kernel_size ?? 1, 256)
      || !bounded(layer.kernel_sizes?.length, 256) || !layer.kernel_sizes.every(k => bounded(k, 256))
      || layer.dilations?.length !== layer.kernel_sizes.length || !layer.dilations.every(d => bounded(d, rate))
      || !activation.length || !activation.every(a => (a?.type ?? a) === 'LeakyReLU')
      || !Array.isArray(model.weights) || !model.weights.length || !model.weights.every(Number.isFinite)) {
    throw new Error('Unsupported A2 capture');
  }
  return nam;
}
