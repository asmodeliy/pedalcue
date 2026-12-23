import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../web/frost-midi.js', import.meta.url), 'utf8');
const midi = runInNewContext(`${source}\nFrostMidi`);

test('NAM import can encode a firmware model name through FrostMidi', () => {
  const bytes = midi.label('Déluxe Lead Model', 15);
  assert.equal(String.fromCharCode(...bytes), 'Deluxe Lead Mod');
  assert.equal(midi.label('사랑으로', 16).length, 0);
});

test('steady status takes two BLE notifications with all live fields intact',()=>{
  for(const level of [0,1,63,127]) for(const bypass of [0,1]){
    const wire=[126,28,1,59,(bypass<<7)|level,143,53,40,40,0,254];
    const full=[...midi.expandStatus(wire)];
    assert.deepEqual(full,[126,28,1,59,255,0,0,bypass,level,1,...wire.slice(5)]);
    const packets=data=>midi.blePackets([240,...Array(2*(data.length+4)).fill(0),247]).length;
    assert.equal(packets(full),3);
    assert.equal(packets(wire),2);
    for(const [index,bad] of [[2,0],[3,60],[5,1],[6,128],[7,115],[8,54],[9,105]]){
      const corrupt=wire.slice();corrupt[index]=bad;
      assert.equal(midi.expandStatus(corrupt),null);
    }
  }
});
