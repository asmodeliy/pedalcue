'use strict';

// Interface language. The page and its scripts keep writing Korean; when another language is
// chosen, every piece of Korean on screen (text, placeholders, labels, dialogs) is swapped for
// its translation from lang.js as the page changes. Same method as the Frost editor's i18n.js.
(() => {
  const LANGUAGES = [['ko', '한국어'], ['en', 'English'], ['zh', '简体中文']];
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  const SKIP = 'script, style, textarea, [data-i18n-skip]';
  const HANGUL = /[가-힣]/;
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function makeTranslator(table) {
    const exact = new Map(Object.entries(table));
    const patterns = Object.entries(table)
      .flatMap(([ko, out]) => (ko.includes('{}') ? [[ko, out]] : /[:：]$/.test(ko) ? [[`${ko} {}`, `${out} {}`]] : []))
      .map(([ko, out]) => [new RegExp(`^${ko.split('{}').map(escapeRe).join('([\\s\\S]*?)')}$`), out, ko.replace(/\{\}/g, '').length, ko])
      .sort((a, b) => b[2] - a[2]);
    // A value that is itself a whole message is translated too; short values (names) stay as written.
    const value = (piece) => (piece.length >= 8 ? exact.get(piece.trim()) ?? piece : piece);
    const byPattern = (core, usable) => {
      for (const [re, out, , ko] of patterns) {
        const match = usable(ko) && core.match(re);
        if (!match) continue;
        let next = 0;
        return out.replace(/\{(\d*)\}/g, (_, n) => value(match[(n === '' ? next++ : Number(n)) + 1] ?? ''));
      }
      return null;
    };
    // "a · b" is one message, or separate pieces joined by the page: try whole, then piece by piece.
    const lookup = (core) => {
      const joined = core.includes(' · ');
      const whole = exact.get(core) ?? byPattern(core, (ko) => !joined || ko.includes(' · '));
      if (whole !== null || !joined) return whole;
      const parts = core.split(' · ');
      const done = parts.map((part) => (HANGUL.test(part) ? exact.get(part) ?? byPattern(part, () => true) ?? part : part));
      return done.some((part, i) => part !== parts[i]) ? done.join(' · ') : byPattern(core, () => true);
    };
    return (text) => {
      if (typeof text !== 'string' || !HANGUL.test(text)) return null;
      const [, lead, core, trail] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const out = lookup(core.replace(/\s+/g, ' '));
      return out === null ? null : lead + out + trail;
    };
  }

  if (typeof module === 'object') { module.exports = { makeTranslator }; return; }

  let language = 'ko';
  let translate = () => null;
  const source = new WeakMap(); // node or element -> what the page wrote, and what is shown

  const skipped = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest(SKIP) !== null;

  function swap(record, key, now, write) {
    if (record[key]?.shown === now) return;
    const out = translate(now);
    if (out === null || out === now) { delete record[key]; return; }
    record[key] = { page: now, shown: out };
    write(out);
  }
  const recordOf = (node) => source.get(node) || source.set(node, {}).get(node);

  function doText(node) {
    if (!skipped(node)) swap(recordOf(node), 'text', node.data, (out) => { node.data = out; });
  }
  function doAttr(el, name) {
    const now = el.getAttribute(name);
    if (now !== null && !skipped(el)) swap(recordOf(el), name, now, (out) => el.setAttribute(name, out));
  }
  function walk(root) {
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1 || root.matches(SKIP)) return;
    for (const el of [root, ...root.querySelectorAll('*')]) for (const name of ATTRS) if (el.hasAttribute(name)) doAttr(el, name);
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) doText(node);
  }
  function restore() {
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const was = source.get(node)?.text;
      source.delete(node);
      if (was && was.shown === node.data) node.data = was.page;
    }
    for (const el of document.body.querySelectorAll('*')) {
      const record = source.get(el);
      source.delete(el);
      if (record) for (const [name, was] of Object.entries(record)) if (el.getAttribute(name) === was.shown) el.setAttribute(name, was.page);
    }
  }

  function setLanguage(next) {
    if (!LANGUAGES.some(([code]) => code === next)) return;
    restore();
    language = next;
    translate = next === 'ko' ? () => null : makeTranslator(window.UI_STRINGS[next]);
    document.documentElement.lang = next;
    if (next !== 'ko') walk(document.body);
    localStorage.setItem('gp5_lang', next);
    window.GP5Native?.setLanguage?.(next);
  }

  for (const name of ['confirm', 'prompt', 'alert']) {
    const native = window[name].bind(window);
    window[name] = (message, ...rest) => native(String(message).split('\n').map((line) => translate(line) ?? line).join('\n'), ...rest);
  }

  new MutationObserver((changes) => {
    if (language === 'ko') return;
    for (const change of changes) {
      if (change.type === 'childList') change.addedNodes.forEach(walk);
      else if (change.type === 'characterData') doText(change.target);
      else doAttr(change.target, change.attributeName);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  window.PageI18n = { setLanguage, language: () => language };

  const select = document.getElementById('lang-select');
  select.replaceChildren(...LANGUAGES.map(([code, label]) => new Option(label, code)));
  select.addEventListener('change', () => setLanguage(select.value));
  const start = localStorage.getItem('gp5_lang') || (['ko', 'zh'].find((code) => navigator.language.startsWith(code)) || 'en');
  if (start !== 'ko') setLanguage(start);
  select.value = language;
})();
