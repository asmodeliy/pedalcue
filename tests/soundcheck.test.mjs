import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const source = readFileSync(new URL('../web/soundcheck.js', import.meta.url), 'utf8');
function rig() {
  const window = {}, nodes = {}, sent = [], timers = [], logs = [];
  const node = () => ({
    children:[], classList:{toggle(){}}, setAttribute(k,v){this[k]=v;},
    addEventListener(k,v){this[k]=v;}, append(n){this.children.push(n);},
    replaceChildren(){this.children=[];}, showModal(){this.open=true;},
  });
  const $ = id => nodes[id] ??= node();
  const state = {instrument:'guitar',confirmedPatch:1,currentPatch:1,songSetlist:[
    {song:'test',parts:[{slot:2,label:'A'},{slot:2,label:'B'},{slot:60,label:'C'}]}]};
  const ctx = {window,$,state,connectionSession:1,frostRecall:null,frostExchange:null,
    setTimeout(f){timers.push(f);return timers.length;},clearTimeout(){},
    document:{createElement:node},patchCode:n=>String(n+1),splitSong:title=>({title}),
    readStage(){sent.push('read');},toast:m=>logs.push(m),
    FrostUi:{async ask(q){
      sent.push([...q]);
      if(q[1]===43)return [126,43,1,q[2],q[3]];
      const r=Array(44).fill(0);r.splice(0,4,126,44,1,q[2]);
      if(!q[2]){r[6]=35;r[7]=8;}return r;
    }}};
  runInNewContext(source,ctx);
  const sound=window.frostSound;
  const status=(note=92,cents=22,flags=128)=>sound.receive([126,28,1,1,255,0,0,0,127,1,flags,note,cents,40,70,66]);
  return {sound,status,$,sent,timers,logs,state,ctx};
}
test('beta.10 reads idle fields, waits for DSP confirmation, keeps tuner separate', async()=>{
  const r=rig();
  r.status();
  assert.equal(r.$('sc-reading').textContent,'-29 dBFS');
  assert.equal(r.$('sc-trim').textContent,'+2 dB');
  await r.sound.toggle();
  await r.sound.toggle();
  assert.deepEqual(r.sent,[[126,43,1,1]]);
  assert.equal(r.$('btn-solo')['aria-pressed'],'false');
  r.timers.shift()();
  assert.equal(r.sent.at(-1),'read');
  r.status(92,85);
  assert.equal(r.$('btn-solo')['aria-pressed'],'true');
  r.status(77,20,129);
  assert.equal(r.$('sc-reading').textContent,'-29 dBFS');
  await r.sound.toggle();
  assert.deepEqual(r.sent.at(-1),[126,43,1,0]);
});
test('older firmware uses the existing macro, changed slots do not send a stale command',async()=>{
  const r=rig();
  r.status(255,64);
  assert.equal(await r.sound.toggle(),false);
  r.status();
  r.state.currentPatch=0;
  assert.equal(await r.sound.toggle(),true);
  assert.deepEqual(r.sent,['read']);
  r.sound.reset();
  assert.equal(r.$('sc-open').hidden,true);
});
test('setlist reads only required pages, combines repeated slots and marks missing measurements',async()=>{
  const r=rig();
  r.status();
  r.$('sc-modal').showModal();
  await r.$('sc-refresh').click();
  assert.deepEqual(r.sent,[[126,44,0],[126,44,40]]);
  assert.equal(r.$('sc-list').children.length,2);
  assert.equal(r.$('sc-list').children[1].children[2].textContent,'연주 대기');
  assert.equal(r.$('sc-summary').textContent,'측정 완료 1 / 2');
});
