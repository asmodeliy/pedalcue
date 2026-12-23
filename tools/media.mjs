// npm run media: takes the pictures on the page from the browser demo. Run `npm run demo` in another terminal first.
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { LANGS } from '../site/page.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8055/';
const media = path.resolve(import.meta.dirname, '../site/media');
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

await Promise.all(LANGS.map(async (lang) => {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await page.goto(`${BASE}demo/?lang=${lang}`);
  await wait(2500);
  const click = (id) => page.evaluate((name) => document.getElementById(name).click(), id);
  const shoot = (name) => page.screenshot({ path: path.join(media, `${name}-${lang}.webp`), type: 'webp', quality: 82 });
  const close = () => page.evaluate(() => document.querySelector('dialog[open]')?.close());
  await shoot('stage');
  await click('btn-tuner');
  await wait(4000);
  await shoot('tuner');
  await click('btn-tuner');
  await wait(600);
  await click('btn-tone-edit');
  await wait(1200);
  await shoot('edit');
  await close();
  await click('btn-tone3000');
  await wait(600);
  await page.evaluate(() => {
    const visible = [...document.querySelectorAll('dialog[open] input')].find((input) => input.checkVisibility());
    visible.value = 'Twin Reverb';
    document.activeElement.blur();
  });
  await shoot('nam');
  await close();
  await click('tab-songs');
  await wait(400);
  await shoot('songs');
  await context.close();
}));
browser.process().kill();
process.exit(0);
