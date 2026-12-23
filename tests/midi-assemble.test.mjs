import test from 'node:test';
import assert from 'node:assert/strict';
import { midiAssembler } from '../bundles/midi-assemble.mjs';

const run = (...chunks) => {
  const out = [];
  const feed = midiAssembler((m) => out.push([...m]));
  chunks.forEach(feed);
  return out;
};

test('SysEx split over several packets arrives once, with real-time bytes aside', () => {
  assert.deepEqual(run([0xf0, 0, 0x32], [1, 0xf8, 2], [0xf7]), [[0xf8], [0xf0, 0, 0x32, 1, 2, 0xf7]]);
});

test('channel messages, running status and stray data', () => {
  assert.deepEqual(run([5, 0xb0, 7], [100, 11, 3, 0xc0, 4]), [[0xb0, 7, 100], [0xb0, 11, 3], [0xc0, 4]]);
});
