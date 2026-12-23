import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../web/live-stage.js', import.meta.url), 'utf8');
function rig() {
  const nodes = {}, sent = [], timers = new Map(), window = {};
  const state = { currentPatch: 4, confirmedPatch: 4, protocol: 'frost', instrument: 'guitar', view: 'setlist' };
  const $ = id => nodes[id] ??= {
    dataset:{}, style:{}, classList:{toggle(){},remove(){}}, setAttribute(){}, matches:()=>false,
    addEventListener(name, handler){this[name] = handler;},
  };
  let next = 0;
  const ctx = {
    window, state, $, performance, frostExchange:null, frostRecall:null, connectionSession:1,
    FrostMidi:runInNewContext(readFileSync(new URL('../web/frost-midi.js',import.meta.url),'utf8')+';FrostMidi'),
    updateStageControls(){}, renderStageNow(){}, updateCurrentPresetCaption(){}, renderTuner(){}, watchStage(){},
    sendFrost(q){sent.push([...q]);return true;},
    FrostUi:{async ask(q){sent.push([...q]);return [126,41,1,q[2]];}},
    setTimeout(fn){timers.set(++next,fn);return next;}, clearTimeout(id){timers.delete(id);},
  };
  runInNewContext(source,ctx);
  const live = window.frostStage;
  live.reset();
  live.wire();
  function status(flags=4,note=255,cents=0) {
    live.receive([126,28,1,4,255,0,0,0,85,1,flags,note,cents+64,40,72,67]);
  }
  return { live, sent, $, state, status, timers, async flush(){
    const work=[...timers.values()];timers.clear();
    for(const fn of work) await fn();
  }};
}

test('legacy rejection and lost extension query both fall back to plain status', async()=>{
  for(const reject of [true,false]){
    const r=rig();
    r.live.read();
    if(reject) r.live.receive([126,28,0]);
    await r.flush();
    r.live.read();
    assert.deepEqual(r.sent,[[126,28,1],[126,28],[126,28]]);
    assert.equal(r.$('backing-mix').hidden,true);
  }
});

test('tuner follows physical pedal without repeating a label request on pitch updates',()=>{
  const r=rig();
  r.status();
  r.status(5,53,-24);
  assert.equal(r.$('live-note').textContent,'F3');
  assert.equal(r.$('live-cents').textContent,'-24 ct');
  assert.equal(r.$('live-reference').textContent,'A4 · 440 Hz');
  assert.equal(r.$('stage-dsp').textContent,'DSP 67%');
  r.status(5,69,2);
  assert.equal(r.$('live-tuner').dataset.pitch,'ok');
  r.status(5);
  assert.equal(r.$('live-pointer').hidden,true);
  r.status();
  assert.equal(r.state.tunerOn,false);
  assert.equal(r.$('m-sl-parts-strip').hidden,false);
  assert.deepEqual(r.sent,[[126,42]]);
});

test('reject stale or truncated labels, clear the active label on disconnect',()=>{
  const r=rig();r.status();
  r.live.receiveLabel([126,42,1,5,1,1,65,66]);
  r.live.receiveLabel([126,42,1,4,1,2,65,66]);
  assert.equal(r.live.label(4),'');
  r.live.receiveLabel([126,42,1,4,1,1,65,66]);
  assert.equal(r.live.label(4),'A · B');
  assert.equal(r.live.conflicts(4,'a','b'),false);
  assert.equal(r.live.conflicts(4,'X','b'),true);
  assert.equal(r.live.conflicts(4,'a','C'),true);
  r.live.reset();
  assert.equal(r.live.label(4),'');
});

test('mix sends the latest level, mute and restore, then drops queued changes on reset',async()=>{
  const r=rig();r.status();
  const move=value=>r.$('backing-volume').input({target:{value}});
  move(48);move(52);move(61);await r.flush();
  r.$('backing-mute').click();await r.flush();
  r.$('backing-mute').click();await r.flush();
  move(85);r.live.reset();await r.flush();
  assert.deepEqual(r.sent.slice(1),[[126,41,61],[126,41,0],[126,41,61]]);
});

test('compact polling is negotiated per connection and refreshes same-slot labels',()=>{
  const r=rig();
  r.live.read();
  r.status();
  r.live.read();
  assert.deepEqual(r.sent.at(-1),[126,28,1]);
  const compact=revision=>r.live.receive([126,28,1,4,255,0,0,0,85,1,128+revision*8,255,64,40,72,67]);
  compact(1);
  r.live.receiveLabel([126,42,1,4,1,1,65,66]);
  r.live.read();
  assert.deepEqual(r.sent.at(-1),[126,28,3]);
  assert.equal(r.live.label(4),'A · B');
  compact(1);
  assert.equal(r.live.label(4),'A · B');
  compact(2);
  assert.equal(r.live.label(4),'');
  assert.deepEqual(r.sent.at(-1),[126,42]);
  r.live.receiveLabel([126,42,1,4,1,1,65,67]);
  assert.equal(r.live.label(4),'A · C');
  r.live.receive([126,28,0]);
  r.live.read();
  assert.deepEqual(r.sent.at(-1),[126,28,1]);
  compact(3);
  r.live.reset();r.live.read();
  assert.deepEqual(r.sent.at(-1),[126,28,1]);
});
