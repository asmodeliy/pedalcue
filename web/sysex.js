'use strict';

// SysEx framing (CRC-8, nibble encoding), raw sends, and the session that probes the open firmware before falling back to stock.

function crc8(bytes) {
  let crc = 0x00;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] & 0xff;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x80) !== 0 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc & 0xff;
}

function addzero(hexStr) {
  let out = '';
  for (let i = 0; i < hexStr.length; i++) out += '0' + hexStr[i];
  return out;
}

function hexStringToBytes(hexStr) {
  const clean = String(hexStr || '').replace(/[^0-9a-fA-F]/g, '');
  const out = [];
  for (let i = 0; i + 1 < clean.length; i += 2) {
    out.push(parseInt(clean.slice(i, i + 2), 16));
  }
  return out;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => (b & 0xff).toString(16).padStart(2, '0').toUpperCase()).join('');
}

function buildGp5Sysex(commandHex) {
  const crcHex = crc8(hexStringToBytes(commandHex)).toString(16).padStart(2, '0').toUpperCase();
  const payload = addzero(crcHex + commandHex.toUpperCase());
  return `8080F0${payload}F7`;
}

function sendRawPacket(hexString, log = true) {
  if (state.mode === 'none') {
    if (!state.offlineNoticeShown) {
      state.offlineNoticeShown = true;
      toast('GP-5 연결 상태를 확인하세요.');
    }
    addLog(`OFFLINE-DEMO: ${hexString}`);
    return false;
  }
  state.txCount++;
  refreshPacketCounts();
  if (log) addLog(`TX(${state.mode}): ${hexString}`);
  if (state.mode === 'ble' && state.protocol === 'frost' && window.GP5Native?.sendBleBatch) {
    return window.GP5Native.sendBleBatch(hexString);
  }
  if (state.mode === 'ble' && window.GP5Native?.sendBleHex) {
    window.GP5Native.sendBleHex(hexString);
    return true;
  }
  if (state.mode === 'usb' && window.GP5Native?.sendUsbHex) {
    return window.GP5Native.sendUsbHex(hexString) !== false;
  }
  return false;
}

function sendMidiCC(ccNum, value) {
  if (state.protocol !== 'stock' && state.protocol !== 'frost') return false;
  const cc = Math.max(0, Math.min(127, ccNum | 0));
  const val = Math.max(0, Math.min(127, Math.round(value)));
  const status = 0xb0 | (state.protocol === 'stock' ? (state.cc?.midi_channel_indexed_from_zero || 0) : 0);
  if (state.mode === 'usb') {
    return sendRawPacket(bytesToHex([status, cc, val]));
  }
  if (state.mode === 'ble') {
    return sendRawPacket(bytesToHex([0x80, 0x80, status, cc, val]));
  }
  return false;
}

let protocolTimer = null;
let connectionSession = 0;
let frostStatusTimer = null;
let frostRecall = null;
let frostQueuedRecall = null;
let frostExchange = null;
let statusWatch = null;
let statusMisses = 0;
let lastFrostReply = 0;

// A suspended WebView can wake up with several expired timers. Start with
// a fresh read before counting misses against the resumed connection.
function resumeStageWatch() {
  if (state.protocol !== 'frost') return;
  clearTimeout(statusWatch);
  statusMisses = 0;
  if (!document.hidden && state.view === 'setlist') {
    lastFrostReply = 0;
    watchStage(150);
  }
}

// Run only on the visible stage. A healthy connection should not compete
// with a recall, calibration, file transfer or an editor request.
function readStage() {
  return window.frostStage ? window.frostStage.read() : sendFrost([0x7e, 0x1c]);
}

function watchStage(delay = window.frostStage?.supported() ? (state.tunerOn ? 170 : 1800) : 6000) {
  clearTimeout(statusWatch);
  if (state.protocol !== 'frost' || document.hidden || state.view !== 'setlist') return;
  statusWatch = setTimeout(() => {
    if (document.hidden || state.view !== 'setlist') return;
    if (document.querySelector('dialog[open]') ||
        frostExchange || frostRecall || window.frostNamWriting?.() || window.frostPresets?.writing() ||
        window.frostUi?.editing() || window.frostStage?.busy() || gainUi.sendTimer ||
        (state.tunerOn && !window.frostStage?.supported())) {
      statusMisses = 0;
      watchStage();
      return;
    }
    if (statusMisses >= 3) {
      statusMisses = 0;
      if (recoverBleProtocol()) return;
      watchStage();
      return;
    }
    if (statusMisses && !state.linkDelayed) {
      state.linkDelayed = true;
      updateConnHeader();
    }
    if (state.tunerOn || Date.now() - lastFrostReply >= 1200) {
      // A rejected read on a dead GATT link also counts as a miss.
      readStage();
      statusMisses++;
      // A single missed pitch should not leave the meter frozen for 1.8 s.
      watchStage(state.tunerOn && statusMisses === 1 ? 520 : 1800);
    } else watchStage();
  }, delay);
}

function invalidateGain() {
  clearTimeout(gainUi.sendTimer);
  gainUi.sendTimer = 0;
  gainUi.token++;
  gainUi.preset = null;
  gainUi.writing = 0;
  gainUi.stages = [];
  $('stage-gain').hidden = true;
}
const frostReader = FrostMidi.reader(handleFrostFrame);

function resetDeviceProtocol() {
  connectionSession++;
  window.frostStage?.reset();
  window.frostSound?.reset();
  invalidateGain();
  clearTimeout(statusWatch);
  statusMisses = lastFrostReply = 0;
  state.linkDelayed = false;
  state.failedRecall = null;
  frostExchange?.finish(null);
  clearTimeout(protocolTimer);
  clearTimeout(frostStatusTimer);
  resetUsbSync();
  frostReader.reset();
  frostRecall = null;
  frostQueuedRecall = null;
  state.protocol = 'none';
  state.recallStatus = 'idle';
  state.confirmedPatch = null;
}

function sendFrost(payload) {
  const frame = buildGp5Sysex(bytesToHex([1, 0, payload.length, ...payload])).slice(4);
  if (state.mode === 'usb') return sendRawPacket(frame, payload[1] !== 0x1c);
  if (state.mode !== 'ble') return false;
  const packets = FrostMidi.blePackets(hexStringToBytes(frame)).map(bytesToHex);
  if (window.GP5Native?.sendBleBatch) {
    if (!window.GP5Native.sendBleBatch(packets.join(' '))) return false;
    state.txCount += packets.length;
    refreshPacketCounts();
    if (payload[1] !== 0x1c) addLog(`TX(ble): ${frame}`);
    return true;
  }
  return packets.every(packet => sendRawPacket(packet, payload[1] !== 0x1c));
}

function frostStorageSession() {
  if (state.protocol !== 'frost' || state.instrument !== 'guitar') {
    throw new Error('오픈 펌웨어를 실행 중인 GP-5를 연결하세요.');
  }
  const session = connectionSession;
  return (payload) => new Promise((resolve, reject) => {
    if (session !== connectionSession || state.protocol !== 'frost') {
      reject(new Error('GP-5 연결이 끊겼습니다. 다시 연결한 뒤 적용을 재시도하세요.'));
      return;
    }
    if (frostRecall) {
      reject(new Error('프리셋 적용이 끝난 뒤 다시 시도하세요.'));
      return;
    }
    if (frostExchange) {
      reject(new Error('GP-5가 앞선 요청을 처리 중입니다.'));
      return;
    }
    const finish = (reply) => {
      clearTimeout(timer);
      frostExchange = null;
      resolve(reply);
    };
    const timer = setTimeout(() => finish(null), 2400);
    frostExchange = { command: payload[1], finish };
    if (!sendFrost(payload)) finish(null);
  });
}

function setProtocolUnsupported(message) {
  clearTimeout(protocolTimer);
  state.protocol = 'unsupported';
  $('sync-progress-lbl').textContent = message;
  updateConnHeader();
}

function recoverBleProtocol() {
  if (state.mode !== 'ble' || !window.GP5Native?.getAutoReconnect?.()
      || !window.GP5Native?.retryBleMidiProtocol) return false;
  $('sync-progress-lbl').textContent = '펌웨어 응답 지연 · 블루투스 다시 연결 중…';
  window.GP5Native.retryBleMidiProtocol();
  return true;
}

function beginDeviceProtocol() {
  resetDeviceProtocol();
  state.protocol = 'probe';
  $('sync-progress-lbl').textContent = 'GP-5 펌웨어 확인 중…';
  updateConnHeader();
  const session = connectionSession;
  const name = state.connectedName.trim();
  // The open firmware announces itself over Bluetooth and USB as "ron-p5".
  const frostName = /^ron-p5\b/i.test(name);
  const wait = state.mode === 'ble' ? 800 : 350;
  function probe(attempt) {
    if (session !== connectionSession || state.protocol !== 'probe') return;
    if (attempt < (frostName || state.mode === 'ble' ? 5 : 3)) {
      sendFrost([0x7e, 0x25]);
      protocolTimer = setTimeout(() => probe(attempt + 1), wait);
      return;
    }
    if (frostName && recoverBleProtocol()) return;
    if (/^(?:valeton[ -]+)?gp-?5(?:[ -]+(?:usb|ble|midi))?$/i.test(name)) {
      state.protocol = 'stock-probe';
      // A cached BLE name can survive reflashing. Require a stock read response before writes.
      syncStockDevice();
      protocolTimer = setTimeout(() => {
        if (state.protocol === 'stock-probe' && !recoverBleProtocol()) {
          setProtocolUnsupported('기기의 펌웨어 응답을 확인하지 못했습니다.');
        }
      }, 3300);
    } else {
      setProtocolUnsupported('호환 펌웨어를 확인할 수 없습니다.');
    }
  }
  probe(0);
}

function activateStockProtocol() {
  clearTimeout(protocolTimer);
  setInstrument('guitar');
  state.protocol = 'stock';
  if (state.mode === 'ble') window.GP5Native?.confirmBleMidiProtocol?.();
  updateConnHeader();
  renderMobileSetlist();
  return applyPendingPatch();
}

function setRecallStatus(status, message) {
  state.recallStatus = status;
  window.frostSound?.sync();
  if (message) $('sync-progress-lbl').textContent = message;
  renderDeck();
}

function clearFrostRecall() {
  clearTimeout(frostStatusTimer);
  frostRecall = null;
}

function startFrostRecall(request) {
  clearFrostRecall();
  const compact = Boolean(request.labels?.rehearsal);
  invalidateGain();
  state.failedRecall = null;
  frostRecall = { ...request, compact, acknowledged: false };
  setRecallStatus('loading', `${patchCode(request.patch)} 전환 요청…`);
  // Rehearsal presets store the song and part in their device names.
  const payload = compact ? [0x7e, 0x1d, request.patch] : FrostMidi.recall(request.patch, request.labels);
  if (!sendFrost(payload)) {
    failFrostRecall('프리셋 전환을 전송하지 못했습니다.');
    return;
  }
  // A notification can be lost after the pedal has already changed tone.
  // Query the actual patch instead of replaying the original write.
  frostStatusTimer = setTimeout(() => {
    if (playQueuedFrostRecall() || !frostRecall) return;
    frostRecall.checking = true;
    frostRecall.deadline = Date.now() + 3500;
    pollFrostRecall();
  }, state.mode === 'ble' ? 1100 : 600);
}

function playQueuedFrostRecall() {
  if (!frostQueuedRecall) return false;
  const queued = frostQueuedRecall;
  frostQueuedRecall = null;
  startFrostRecall(queued);
  return true;
}

function failFrostRecall(message) {
  if (playQueuedFrostRecall()) return;
  state.failedRecall = frostRecall;
  clearFrostRecall();
  if (state.confirmedPatch !== null) state.currentPatch = state.confirmedPatch;
  setRecallStatus('failed', message);
}

function pollFrostRecall() {
  if (state.protocol !== 'frost' || !(frostRecall?.acknowledged || frostRecall?.checking)) return;
  if (Date.now() >= frostRecall.deadline) {
    failFrostRecall('GP-5에서 프리셋 적용을 확인하지 못했습니다.');
    return;
  }
  if (!sendFrost([0x7e, 0x1c])) {
    failFrostRecall('GP-5 연결을 확인한 뒤 다시 전환하세요.');
    return;
  }
  // Only retry slowly when a response is missing. A busy reply schedules the next check.
  scheduleFrostStatus(480);
}

function scheduleFrostStatus(delay) {
  clearTimeout(frostStatusTimer);
  frostStatusTimer = setTimeout(pollFrostRecall, delay);
}

function handleFrostFrame(frame) {
  let data = FrostMidi.payload(frame, crc8);
  if (!data || data[0] !== 0x7e) return;
  if (['probe', 'stock-probe'].includes(state.protocol)
      && data[1] === 0x25 && (data.length === 7 || data.length === 8) && data[2] === 1
      && data[3] === 0x52 && data[4] === 0x50 && data[5] === 0x35) {
    if (data[6] !== 1) {
      setProtocolUnsupported('오픈 펌웨어 버전을 지원하지 않습니다.');
      return;
    }
    const bass = data.length === 8;
    if (bass && (!state.bassBank.length || data[7] !== state.bassBank.length)) {
      setProtocolUnsupported('베이스 프리셋 목록을 불러올 수 없습니다.');
      return;
    }
    clearTimeout(protocolTimer);
    resetUsbSync();
    setInstrument(bass ? 'bass' : 'guitar');
    state.protocol = 'frost';
    if (state.mode === 'ble') window.GP5Native?.confirmBleMidiProtocol?.();
    $('sync-progress-lbl').textContent = '오픈 펌웨어 확인 완료';
    updateConnHeader();
    renderPatchGrid();
    renderRehearsalShortcuts();
    watchStage();
    syncAfterConnect();
    return;
  }
  if (state.protocol !== 'frost') return;
  if (data[1] === 0x1c && data.length === 11) {
    data = FrostMidi.expandStatus(data);
    if (!data) return;
  }
  // A telemetry reply already in transit must never acknowledge a later recall.
  if (frostRecall && data[1] === 0x1c && data.length === 16) return;
  lastFrostReply = Date.now();
  statusMisses = 0;
  if (state.linkDelayed) {
    state.linkDelayed = false;
    updateConnHeader();
  }
  // Live telemetry re-arms the watch after applying the current tuner state.
  if (data[1] !== 0x1c || data.length !== 16 || data[2] !== 1 || !window.frostStage) watchStage();
  if (frostExchange?.command === data[1] && !(data[1] === 0x1c && data.length === 16)) {
    frostExchange.finish(Uint8Array.from(data));
    return;
  }
  if (data[1] === 0x2a) {
    window.frostStage?.receiveLabel(data);
    return;
  }
  if (data[1] === 0x1c) window.frostStage?.receive(data);
  const recallAck = frostRecall && !frostRecall.acknowledged && (frostRecall.compact
    ? data[1] === 0x1d && data.length === 3
    : data[1] === 0x25 && data.length === 4 && data[3] === frostRecall.patch);
  if (recallAck) {
    if (playQueuedFrostRecall()) return;
    if (data[2] !== 1) {
      failFrostRecall(`${patchCode(frostRecall.patch)} 프리셋을 GP-5가 불러오지 못했습니다.`);
      return;
    }
    frostRecall.acknowledged = true;
    frostRecall.deadline = Date.now() + 10000;
    scheduleFrostStatus(75);
  } else if (data[1] === 0x1c && (data.length === 10 || data.length === 16) && data[2] === 1) {
    const [, , , current, queued, busy, error, bypass, volume, ready] = data;
    window.frostUi?.status(bypass, volume);
    if (frostRecall && !frostRecall.acknowledged && !frostRecall.checking) return;
    if (busy || queued !== 255) {
      if (frostRecall) scheduleFrostStatus(80);
      return;
    }
    if (current >= FrostMidi.presetCount) return;
    const changed = state.confirmedPatch !== current;
    const requestedByApp = Boolean(frostRecall);
    if (ready && !error) state.confirmedPatch = current;
    if (frostRecall) {
      if (error) {
        failFrostRecall(`${patchCode(frostRecall.patch)} 프리셋 적용 실패 (${error})`);
        return;
      }
      if (!ready || current !== frostRecall.patch) {
        scheduleFrostStatus(80);
        return;
      }
      clearFrostRecall();
    }
    if (error && !frostRecall) {
      setRecallStatus('failed', `프리셋 적용 실패 (${error})`);
      return;
    }
    if (ready && !error && state.confirmedPatch !== null) {
      window.frostSound?.receive(data);
      if (!changed && state.recallStatus === 'idle') return;
      if (!changed && state.failedRecall && current !== state.failedRecall.patch) return;
      state.failedRecall = null;
      invalidateGain();
      state.currentPatch = state.confirmedPatch;
      window.frostStage?.clearLabel();
      window.frostStage?.readLabel(current);
      setRecallStatus('idle', `${patchCode(current)} 프리셋 적용 확인`);
      window.frostUi?.presetChanged();
      const token = gainUi.token;
      setTimeout(() => {
        if (token === gainUi.token && state.currentPatch === current) afterRecallGain(current, requestedByApp);
      }, 150);
    }
  }
}
