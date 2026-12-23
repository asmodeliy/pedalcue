// Builds the static site into build/site: the page in three languages and the browser demo.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LANGS, page } from '../site/page.mjs';

const root = path.resolve(import.meta.dirname, '..');
export const out = path.join(root, 'build/site');

export function buildSite() {
  const demo = path.join(out, 'demo');
  const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(demo, { recursive: true });
  run('tools/assets.sh', demo);
  run('npx', 'esbuild', 'tools/demo-pedal.mjs', '--bundle', '--minify', '--format=iife', '--log-level=warning', `--outfile=${demo}/demo-pedal.js`);
  const app = readFileSync(path.join(demo, 'index.html'), 'utf8');
  writeFileSync(path.join(demo, 'index.html'), app.replace('<div id="toast"', '<script src="demo-pedal.js"></script>\n  <div id="toast"'));
  for (const name of ['fonts', 'media', 'site.css', 'site.js', 'icon.svg']) cpSync(path.join(root, 'site', name), path.join(out, name), { recursive: true });
  for (const lang of LANGS) {
    const dir = path.join(out, lang === 'en' ? '' : lang);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'index.html'), page(lang));
  }
}

if (process.argv[1] === import.meta.filename) buildSite();
