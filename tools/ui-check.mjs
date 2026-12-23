// npm run ui-check: opens every screen and dialog of the browser demo in three languages and looks for overflow,
// cut text, leftover Korean, low contrast, small touch targets and errors. THEMES=all checks every colour theme too.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { a11y } from './a11y.mjs';
import { buildSite, out } from './site.mjs';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
buildSite();
const server = http.createServer((req, res) => {
  const name = path.normalize(decodeURIComponent(req.url.split('?')[0])).replace(/\/$/, '/index.html');
  try {
    const body = readFileSync(path.join(out, name));
    res.writeHead(200, { 'content-type': `${TYPES[path.extname(name)] || 'application/octet-stream'}; charset=utf-8` }).end(body);
  } catch {
    res.writeHead(name === '/favicon.ico' ? 204 : 404).end();
  }
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));

const VIEWS = ['setlist', 'songs', 'patches', 'settings'];
const DIALOGS = ['btn-tone-edit', 'btn-tone-library', 'btn-tone3000', 'btn-practice', 'btn-edit-setlist', 'sc-open', 'btn-footswitch',
  'btn-preset-manager', 'btn-diagnostic', 'btn-bin-builder', 'btn-guitar-library', 'btn-looper'];
const findings = new Map();
let checked = 0;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

function layout(korean) {
  const bad = [];
  const top = document.querySelector('dialog[open]') || document.body;
  const scrolls = (el) => { for (let e = el.parentElement; e; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowX)) return true; return false; };
  for (const el of top.querySelectorAll('*')) {
    if (el.closest('svg, #toast') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const box = el.getBoundingClientRect();
    const css = getComputedStyle(el);
    const label = `${el.tagName.toLowerCase()}#${el.id}.${el.className} “${el.textContent.trim().slice(0, 30)}”`;
    if (box.width > 1 && (box.right > innerWidth + 1 || box.left < -1) && !scrolls(el)) bad.push(`outside screen: ${label}`);
    if (el.textContent.trim() && el.scrollWidth > el.clientWidth + 1 && el.clientWidth && !el.matches('select, input, textarea')
      && !/auto|scroll/.test(css.overflowX) && css.display !== 'inline' && css.textOverflow !== 'ellipsis') bad.push(`cut: ${label}`);
    // Song names stay in their own language.
    if (!korean && !el.children.length && /[가-힣]/.test(el.textContent) && !el.matches('option') && !el.textContent.includes('사랑으로')) bad.push(`not translated: ${label}`);
  }
  return bad;
}

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
async function check(lang, theme, width, height) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const where = `${lang} ${theme || 'default'} ${width}x${height}`;
  const note = (what, screen) => findings.set(what, [...(findings.get(what) || []), `${screen} ${where}`]);
  page.on('pageerror', (error) => note(`page error: ${error.message}`, ''));
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument((value) => { try { localStorage.setItem('gp5_theme', value); } catch { /* blank page */ } }, theme);
  await page.goto(`http://127.0.0.1:${server.address().port}/demo/?lang=${lang}`);
  await page.waitForFunction(() => document.querySelector('.part-card'));
  await wait(1500);
  const look = async (screen) => {
    await wait(250);
    for (const what of [...await page.evaluate(layout, lang === 'ko'), ...await page.evaluate(a11y)]) note(what, screen);
    checked += 1;
  };
  for (const view of VIEWS) { await page.evaluate((id) => document.getElementById(id).click(), `tab-${view}`); await look(view); }
  for (const id of DIALOGS) {
    await page.evaluate((name) => document.getElementById(name).click(), id);
    await wait(400);
    if (await page.evaluate(() => !document.querySelector('dialog[open]'))) note('no dialog opened', id);
    await look(id);
    await page.evaluate(() => document.querySelector('dialog[open]')?.close());
  }
  await context.close();
}
const themes = process.env.THEMES === 'all' ? ['vintage', 'noir', 'color', 'colordark', 'precise'] : [];
await Promise.all([
  ...['ko', 'en', 'zh'].map((lang) => check(lang, '', 360, 760)),
  check('en', '', 760, 360),
  ...themes.map((theme) => check('en', theme, 390, 844)),
]);
for (const [what, where] of findings) console.log(`${what}\n    ${where.slice(0, 3).join(', ')}${where.length > 3 ? ` and ${where.length - 3} more` : ''}`);
console.log(`${checked} screens, ${findings.size} findings`);
browser.process().kill();
process.exit(findings.size ? 1 : 0);
