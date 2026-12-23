// The phone's .bin editor must produce exactly what the desktop Python tool it was ported from produces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Htfw from '../bundles/htfw.mjs';

// Valeton's firmware is not ours to ship: point these at your own copy to run the round-trip tests.
const { GP5_STOCK_BIN: stockPath = '', GP5_FW_TOOL: tool = '' } = process.env;
const skip = !(existsSync(stockPath) && existsSync(tool)) && 'set GP5_STOCK_BIN and GP5_FW_TOOL';

test('a boot GIF is a 160x34 GIF89a that fits and plays once', () => {
  const frame = new Uint8Array(160 * 34).map((_, i) => (i % 7 === 0 ? 1 : 0));
  const gif = Htfw.encodeGif([frame, frame, frame], [[0, 0, 0], [255, 255, 255]], [12, 14, 35]);
  assert.equal(String.fromCharCode(...gif.slice(0, 6)), 'GIF89a');
  assert.ok(Buffer.from(gif).includes('NETSCAPE2.0'));
  assert.deepEqual(Htfw.gifInfo(gif, 0), { length: gif.length, width: 160, height: 34, frames: 3 });
});

test('preset and logo edits match the Python tool byte for byte', { skip }, () => {
  const stock = new Uint8Array(readFileSync(stockPath));
  const info = Htfw.parse(stock);
  assert.equal(info.presets.length, 50);

  const gif = Htfw.encodeGif([new Uint8Array(160 * 34)], [[0, 0, 0], [255, 255, 255]], [20]);
  let mine = Htfw.setPreset(stock, 3, { name: 'My Tone', volume: 63, bpm: 128 });
  mine = Htfw.setBootGif(mine, gif);

  const dir = mkdtempSync(join(tmpdir(), 'htfw-'));
  try {
    const run = (...args) => execFileSync('python3', ['-I', tool, ...args], { stdio: 'pipe' });
    const unpacked = join(dir, 'unpacked');
    run('unpack', stockPath, unpacked);
    writeFileSync(join(dir, 'logo.gif'), gif);
    run('patch-boot-gif', unpacked, join(dir, 'logo.gif'));
    run('patch-preset-name', unpacked, '3', 'My Tone');
    const sec = readFileSync(join(unpacked, 'sec4_e.bin'));
    sec[2 * 0x400 + 0x15] = 63;
    sec[2 * 0x400 + 0x16] = 128;
    writeFileSync(join(unpacked, 'sec4_e.bin'), sec);
    run('repack', unpacked, join(dir, 'out.bin'));
    assert.ok(Buffer.from(mine).equals(readFileSync(join(dir, 'out.bin'))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(Htfw.parse(mine).presets[2].name, 'My Tone');
  assert.equal(Htfw.parse(mine).presets[2].volume, 63);
  // A second logo still has the whole stock slot to work with.
  assert.equal(Htfw.parse(mine).logoRoom, info.logoRoom);
});

test('copying a preset and damaged files', { skip }, () => {
  const stock = new Uint8Array(readFileSync(stockPath));
  const copied = Htfw.setPreset(stock, 1, { templateSlot: 5 });
  assert.equal(Htfw.parse(copied).presets[0].name, Htfw.parse(stock).presets[4].name);
  const broken = Uint8Array.from(stock);
  broken[5000] ^= 1;
  assert.throws(() => Htfw.parse(broken), /체크섬/);
  assert.throws(() => Htfw.parse(new Uint8Array(200)), /GP-5/);
});
