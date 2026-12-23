import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
const usb = createRequire(import.meta.url)('../web/usb-stage.js');
const gp = {name:'ron-p5 GP-5',id:3,inputs:1,outputs:1};
const keys = {...gp,name:'USB Keyboard',id:8};
test('prefer one duplex GP-5, skip keyboard, ambiguous ports and shared PID',()=>{
  for(const devices of [[keys],[{...gp,name:'GP-50'}],[{...gp,inputs:0}],[{...gp,outputs:0}],[gp,{...gp,id:1}]]){
    assert.equal(usb.observe({devices,candidate:true},true,true),null);
  }
  assert.equal(usb.observe({devices:[keys,gp]},true,true),gp);
  assert.equal(usb.observe({devices:[gp]},true,true),null);
  assert.equal(usb.status('usb','probe'),'페달 응답 확인 중');
  assert.equal(usb.status('usb','frost'),'USB MIDI 연결됨');
});
test('unplug re-arms, respect manual disconnect, firmware and existing sessions',()=>{
  usb.observe({devices:[]},true,true);
  usb.firmware(true);
  const payload={devices:[gp]};
  assert.equal(usb.observe(payload,true,true),null);
  usb.firmware(false);
  assert.equal(usb.observe(payload,false,true),null);
  assert.equal(usb.observe(payload,true,false),null);
  usb.select(gp.id);
  assert.equal(usb.observe(payload,true,true),null);
  usb.observe({devices:[keys]},true,true);
  assert.equal(usb.observe(payload,true,true),gp);
});

test('USB audio distinguishes active streams from direct monitoring and rejects invalid replies',()=>{
  const reply=Uint8Array.from([126,33,1,0,1,0,...Array(26).fill(0)]);
  assert.deepEqual(usb.media(reply),{direct:false,play:true,rec:false});
  assert.equal(usb.media(reply.slice(0,6)),null);
  reply[5]=255;
  assert.equal(usb.media(reply),null);
  assert.equal(usb.media(null),null);
});
