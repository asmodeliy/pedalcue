'use strict';

// Only claim a known, duplex pedal once per physical attachment. A shared
// test VID:PID by itself does not establish the identity of a MIDI device.
const UsbStage = (() => {
  let tried = null, info = {}, installing = false;
  const candidates = devices => devices.filter(d => d.inputs > 0 && d.outputs > 0 &&
    /^(?:(?:ron-p5|valeton)\s+)?(?:gp-?5|opengp5)(?:\s+(?:usb|midi|open fw))*$/i.test(d.name.trim()));
  function observe(payload, enabled, idle) {
    info = payload;
    const devices = payload.devices || [];
    if (!devices.some(d => d.id === tried)) tried = null;
    const known = candidates(devices);
    if (!enabled || !idle || installing || known.length !== 1 || tried !== null) return null;
    tried = known[0].id;
    return known[0];
  }
  function status(mode, protocol) {
    if (installing) return '업데이트 작업 중';
    if (mode === 'usb') return ['frost','stock'].includes(protocol) ? 'USB MIDI 연결됨'
      : protocol === 'unsupported' ? 'USB 감지 · 페달 응답 없음' : '페달 응답 확인 중';
    if (info.host === false) return 'USB 호스트 미지원';
    if (info.midi === false) return 'Android MIDI 미지원';
    const count = candidates(info.devices || []).length;
    if (count > 1) return '사용할 GP-5를 선택하세요';
    if (count) return 'GP-5 MIDI 포트 감지';
    if (info.candidate) return 'USB 감지 · MIDI 포트 대기';
    return 'GP-5를 USB로 연결하세요';
  }
  function media(reply) {
    if (reply?.length !== 32 || reply[0] !== 126 || reply[1] !== 33 || reply[2] !== 1 ||
        reply.slice(3,6).some(v => v !== 0 && v !== 1)) return null;
    return { direct: !!reply[3], play: !!reply[4], rec: !!reply[5] };
  }
  return { media, observe, status, select(id){tried=id;}, firmware(busy){installing=busy;} };
})();
if (typeof module !== 'undefined') module.exports = UsbStage;
