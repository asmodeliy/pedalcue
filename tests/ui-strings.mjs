// Every Korean piece of text the app can show, taken from its sources. A `${...}` hole becomes {}.
import { readFileSync, readdirSync } from 'node:fs';

const HANGUL = /[가-힣]/;
const tidy = (s) => s.replace(/\\n/g, ' ').replace(/\\(['"`\\])/g, '$1').replace(/\s+/g, ' ').trim();

function jsStrings(source, out) {
  let i = 0;
  let last = '';
  const readString = (quote) => {
    let text = '';
    for (i += 1; i < source.length && source[i] !== quote; i += 1) {
      if (source[i] === '\\') { text += source[i] + source[i + 1]; i += 1; } else text += source[i];
    }
    return text;
  };
  const readTemplate = () => {
    let text = '';
    for (i += 1; i < source.length && source[i] !== '`'; i += 1) {
      if (source[i] === '\\') { text += source[i] + source[i + 1]; i += 1; }
      else if (source[i] === '$' && source[i + 1] === '{') { i += 2; code('}'); text += '{}'; }
      else text += source[i];
    }
    return text;
  };
  const add = (text) => {
    if (!HANGUL.test(text)) return;
    if (/<[a-z]/i.test(text)) { htmlStrings(text, out); return; }
    out.add(tidy(text));
  };
  function code(until) {
    let depth = 0;
    for (; i < source.length; i += 1) {
      const c = source[i];
      if (c === '/' && source[i + 1] === '/') { while (i < source.length && source[i] !== '\n') i += 1; continue; }
      if (c === '/' && source[i + 1] === '*') { i = source.indexOf('*/', i + 2) + 1; continue; }
      if (c === '/' && (last === '' || '(,=:[!&|?{};+-*<>~^%'.includes(last))) {
        let inClass = false;
        for (i += 1; i < source.length && source[i] !== '\n'; i += 1) {
          if (source[i] === '\\') i += 1;
          else if (source[i] === '[') inClass = true;
          else if (source[i] === ']') inClass = false;
          else if (source[i] === '/' && !inClass) break;
        }
        last = ')';
        continue;
      }
      if (c === "'" || c === '"') { add(readString(c)); last = ')'; continue; }
      if (c === '`') { add(readTemplate()); last = ')'; continue; }
      if (c === '{') depth += 1;
      if (c === '}') {
        if (until === '}' && depth === 0) return;
        depth -= 1;
      }
      if (!/\s/.test(c)) last = c;
    }
  }
  code();
}

function htmlStrings(source, out) {
  const text = source.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/g, '');
  const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
  for (const [, value] of text.matchAll(/\b(?:placeholder|title|aria-label|alt)="([^"]*)"/g)) if (HANGUL.test(value)) out.add(tidy(decode(value)));
  for (const piece of text.split(/<[^>]*>/)) if (HANGUL.test(piece)) out.add(tidy(decode(piece)));
}

export const FILES = ['index.html', 'state.js', 'sysex.js', 'commands.js', 'incoming.js', 'stage-view.js', 'live-gain.js', 'setlist-editor.js', 'native-events.js', 'app.js', 'live-stage.js', 'soundcheck.js', 'usb-stage.js', 'nam.js', 'tone-ui.js', 'preset-manager.js', 'pedal-settings.js', 'practice.js', 'extras.js', 'bin-builder.js', 'frost-tone.js', 'gain-tool.js', 'frost-midi.js'];

export function uiStrings() {
  const out = new Set();
  for (const file of FILES) {
    const source = readFileSync(new URL(`../web/${file}`, import.meta.url), 'utf8');
    if (file.endsWith('.html')) htmlStrings(source, out);
    else jsStrings(source, out);
  }
  out.delete('언어 · Language'); // the language menu's own label is the same in every language
  return [...out].sort();
}

// Text produced by the Android side and the bundled tone recipes. "a" + x + "b" is one pattern.
export function nativeStrings() {
  const out = new Set();
  const lit = '"(?:[^"\\\\\\n]|\\\\.)*"';
  const part = `${lit}|[A-Za-z_][\\w.]*(?:\\([^()]*(?:\\([^()]*\\))?[^()]*\\))?`;
  const chain = new RegExp(`${lit}(?:\\s*\\+\\s*(?:${part}))*`, 'g');
  const add = (text) => { if (HANGUL.test(text)) out.add(tidy(text)); };
  const java = new URL('../android/java/app/pedalcue/', import.meta.url);
  for (const file of readdirSync(java).filter((f) => f.endsWith('.java') && f !== 'I18n.java')) {
    for (const [match] of readFileSync(new URL(file, java), 'utf8').matchAll(chain)) {
      add((match.match(new RegExp(part, 'g')) || []).map((p) => (p.startsWith('"') ? p.slice(1, -1) : '{}')).join(''));
    }
  }
  const recipes = readFileSync(new URL('../web/tone-recipes.json', import.meta.url), 'utf8');
  for (const [match] of recipes.matchAll(new RegExp(lit, 'g'))) add(match.slice(1, -1));
  return [...out].filter((s) => !s.startsWith('<!doctype')).sort();
}
