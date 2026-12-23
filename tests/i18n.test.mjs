// Every Korean string the app can show has an English and a Chinese translation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { uiStrings, nativeStrings } from './ui-strings.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const window = {};
new Function('window', read('../web/lang.js'))(window);
const module = { exports: {} };
new Function('module', 'window', read('../web/i18n.js'))(module, window);
const { makeTranslator } = module.exports;

test('no string is missing and every hole is kept', () => {
  const holes = (s) => (s.match(/\{\d*\}/g) || []).length;
  for (const code of ['en', 'zh']) {
    const table = window.UI_STRINGS[code];
    assert.deepEqual([...uiStrings(), ...nativeStrings()].filter((s) => !(s in table)), [], `${code}: untranslated`);
    for (const [korean, other] of Object.entries(table)) assert.equal(holes(other), holes(korean), `${code}: ${korean}`);
  }
});

test('patterns keep names and values as written', () => {
  const en = makeTranslator(window.UI_STRINGS.en);
  assert.equal(en('P57 “사랑” 를 덮어쓸까요?'), 'Overwrite P57 “사랑”?');
  assert.equal(en('3곡을 페달에 저장했습니다.'), 'Saved 3 songs to the pedal.');
  assert.equal(en('  저장  '), '  Save  ');
  assert.equal(en('2곳을 고친 a.bin · 저장 위치를 고르세요. 설치는 설정 → GP-5 펌웨어에서 합니다.'),
    'a.bin with 2 changes · choose where to save. Install it from Settings → GP-5 firmware.');
  assert.equal(en('Metallica · 파트 3개'), 'Metallica · 3 parts');
  assert.equal(en('Yellow Rhythm+'), null);
  const zh = makeTranslator(window.UI_STRINGS.zh);
  assert.equal(zh('P57 “사랑” 를 덮어쓸까요?'), '覆盖 P57“사랑”？');
  assert.equal(zh('2곳을 고친 a.bin · 저장 위치를 고르세요. 설치는 설정 → GP-5 펌웨어에서 합니다.'),
    'a.bin，共 2 处更改 · 请选择保存位置。安装请到“设置 → GP-5 固件”。');
});
