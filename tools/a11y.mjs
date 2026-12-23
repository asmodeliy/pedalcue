// Runs inside the page: text contrast (4.5:1, large text 3:1), touch targets (44 px), names on controls, text size.
export function a11y() {
  const bad = [];
  const top = document.querySelector('dialog[open], .call, .sheet') || document.body;
  // A canvas turns any CSS colour, oklch() included, into sRGB bytes.
  const brush = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', {
    willReadFrequently: true,
  });
  const known = new Map();
  const parse = (c) => {
    if (!known.has(c)) {
      brush.clearRect(0, 0, 1, 1);
      brush.fillStyle = c;
      brush.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = brush.getImageData(0, 0, 1, 1).data;
      known.set(c, [r, g, b, a / 255]);
    }
    return known.get(c);
  };
  const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3]));
  const lum = (c) => {
    const [r, g, b] = c.map((v) =>
      v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const backdrop = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const css = getComputedStyle(e);
      if (css.backgroundImage.includes('url(')) return null;
      const c = parse(css.backgroundColor);
      if (c[3]) layers.push(c);
      if (c[3] === 1) break;
    }
    return layers.reverse().reduce((b, f) => over(f, b), [255, 255, 255]);
  };
  const name = (el) => {
    const words = (el.getAttribute('aria-label') || el.textContent || el.id || '')
      .trim()
      .replace(/\s+/g, ' ');
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${el.className?.baseVal ?? el.className} “${words.slice(0, 24)}”`;
  };
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  for (const el of top.querySelectorAll('*')) {
    if (el.closest('svg, #toast, [data-a11y-skip]') || !shown(el)) continue;
    const css = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || box.right < 0) continue;
    const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (text && !el.closest(':disabled, [aria-disabled="true"]')) {
      const size = parseFloat(css.fontSize);
      if (size < 12) bad.push(`text ${size}px: ${name(el)}`);
      const back = backdrop(el);
      if (back) {
        const [a, b] = [lum(over(parse(css.color), back)), lum(back)].sort((x, y) => y - x);
        const ratio = (a + 0.05) / (b + 0.05);
        const need = size >= 24 || (size >= 18.66 && css.fontWeight >= 700) ? 3 : 4.5;
        if (ratio < need) bad.push(`contrast ${ratio.toFixed(2)}: ${name(el)}`);
      }
    }
    if (!el.matches('button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button]'))
      continue;
    const label = el.labels?.[0];
    const wrap = label?.contains(el) ? label.getBoundingClientRect() : box;
    const [w, h] = [Math.max(box.width, wrap.width), Math.max(box.height, wrap.height)].map(Math.round);
    if ((w < 44 || h < 44) && css.display !== 'inline') bad.push(`target ${w}x${h}: ${name(el)}`);
    const named =
      el.getAttribute('aria-label') ||
      el.getAttribute('aria-labelledby') ||
      el.title ||
      label?.textContent.trim() ||
      (!el.matches('input, select, textarea') &&
        (el.textContent.trim() || el.querySelector('img[alt]:not([alt=""])')));
    if (!named) bad.push(`no name: ${name(el)}`);
  }
  return bad;
}
