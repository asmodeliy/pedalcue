'use strict';

// Everything the pedal sends back over BLE or USB, for both firmwares.

function getEffectId(bytes, start) {
  let id = '';
  for (let i = 0; i < 8; i++) {
    if (bytes[start + i] !== undefined) {
      id += (bytes[start + i] & 0xff).toString(16).padStart(2, '0');
    }
  }
  return id;
}

function parsePatchNames(bytes) {
  const readName = (start) => {
    let s = '';
    for (let i = 0; i < 20; i += 2) {
      const code = (bytes[i + start] || 0) * 16 + (bytes[i + start + 1] || 0);
      if (code >= 32 && code < 127) s += String.fromCharCode(code);
    }
    return s.trim();
  };
  const baseIdx = ((bytes[7] || 0) * 16 + (bytes[8] || 0)) * 5;
  const offsets = [23, 63, 103, 143, 183];
  for (let i = 0; i < offsets.length; i++) {
    if (baseIdx + i < 100) {
      const nm = readName(offsets[i]);
      if (nm) state.patchNames[baseIdx + i] = nm;
    }
  }
}

function assignBlockEffect(blockName, effectId) {
  if (!state.blocks[blockName]) state.blocks[blockName] = {};
  state.blocks[blockName].effectId = effectId;
  const blockCfg = state.sysex?.blocks?.find((b) => b.name === blockName);
  const eff = blockCfg?.effects?.[effectId];
  state.blocks[blockName].effectName = eff?.name || '';
}

// USB MIDI uses CRC-8 nibble frames with a packet count and a zero-based sequence number.
let usbRead = null;
let usbFrame = null;
let usbToneTimer = null;

function resetUsbSync() {
  clearTimeout(usbRead?.timer);
  clearTimeout(usbToneTimer);
  usbRead = null;
  usbFrame = null;
  usbToneTimer = null;
}

function readUsbBank(selector) {
  if (state.mode !== 'usb' || usbRead || !['stock', 'stock-probe'].includes(state.protocol)) return;
  const request = { selector, frames: [], total: null, patch: state.currentPatch };
  usbRead = request;
  request.timer = setTimeout(() => {
    usbRead = null;
    $('sync-progress-lbl').textContent = 'GP-5 응답 시간 초과 · SYNC로 재시도';
    addLog(`USB read timeout (${selector.toString(16)})`);
  }, 3000);
  $('sync-progress-lbl').textContent = selector === 0x40 ? 'GP-5 슬롯 읽는 중…' : '현재 프리셋 읽는 중…';
  sendRawPacket(buildGp5Sysex(`01000212${selector.toString(16)}`));
}

function scheduleUsbToneRead() {
  clearTimeout(usbToneTimer);
  usbToneTimer = setTimeout(() => {
    if (state.mode !== 'usb' || state.protocol !== 'stock') return;
    if (usbRead) scheduleUsbToneRead();
    else readUsbBank(0x41);
  }, 300);
}

function handleUsbFrame(frame) {
  const encoded = frame.slice(1, -1);
  if (encoded.length < 8 || encoded.length % 2 || encoded.some((byte) => byte > 15)) return;
  const decoded = [];
  for (let i = 0; i < encoded.length; i += 2) decoded.push((encoded[i] << 4) | encoded[i + 1]);
  const [crc, total, index, length, ...data] = decoded;
  if (length !== data.length || crc8(decoded.slice(1)) !== crc) return;

  const request = usbRead;
  if (state.protocol === 'stock' && index === 0 && total === 1 && data[0] === 0x12 && data[1] === 0x43 && data[2] < 100) {
    if (state.currentPatch !== data[2]) {
      state.currentPatch = data[2];
      renderDeck();
      renderPatchGrid();
      scheduleUsbToneRead();
    }
  }
  if (!request || !total || index !== request.frames.length) return;
  if (index === 0) {
    if (data[0] !== 0x12 || data[1] !== request.selector) return;
    request.total = total;
  }
  if (total !== request.total) return;
  request.frames.push(data);
  if (request.frames.length !== total) return;

  clearTimeout(request.timer);
  usbRead = null;
  const payload = request.frames.flat().slice(2);
  if (request.selector === 0x40 && payload.length === 2000) {
    state.devicePatchNames = Array.from({ length: 100 }, (_, slot) => {
      const name = payload.slice(slot * 20 + 4, (slot + 1) * 20);
      return String.fromCharCode(...name).split('\0', 1)[0].trim();
    });
    renderDeck();
    renderPatchGrid();
    renderMobileSetlist();
    if (state.protocol === 'stock-probe' && activateStockProtocol()) return;
    readUsbBank(0x43);
  } else if (request.selector === 0x43) {
    scheduleUsbToneRead();
  } else if (request.selector === 0x41 && request.patch === state.currentPatch && readUsbTone(payload)) {
    $('sync-progress-lbl').textContent = state.devicePatchNames ? '현재 프리셋과 기기 슬롯 동기화' : '현재 프리셋 동기화';
  } else if (request.selector === 0x41 && request.patch !== state.currentPatch) {
    scheduleUsbToneRead();
  } else {
    $('sync-progress-lbl').textContent = 'GP-5 응답 형식 확인 필요';
  }
}

function readUsbTone(payload) {
  if (payload.length !== 466) return false;
  const view = new DataView(Uint8Array.from(payload).buffer);
  // The GP-5 body has 16-byte settings and 390-byte tone records.
  if (view.getUint32(40, true) !== 0x00100001 || view.getUint32(60, true) !== 0x01860002) return false;
  const mask = view.getUint32(68, true);
  const chain = payload.slice(76, 86).map((id) => BLOCK_ORDER.find((key) => BLOCK_META[key].id === id));
  if (chain.includes(undefined) || new Set(chain).size !== BLOCK_ORDER.length) return false;
  for (const [key, { id }] of Object.entries(BLOCK_META)) {
    const offset = 90 + id * 4;
    assignBlockEffect(key, bytesToHex(payload.slice(offset, offset + 4)).toLowerCase());
    state.blocks[key].enabled = Boolean(mask & (1 << id));
  }
  state.patchVolume = Math.max(0, Math.min(100, view.getUint32(48, true)));
  $('patch-vol-slider').value = String(state.patchVolume);
  $('patch-vol-val').textContent = String(state.patchVolume);
  renderDeck();
  return true;
}

function handleUsbMidi(hex) {
  const bytes = hexStringToBytes(hex);
  if (state.protocol === 'stock' && !usbFrame && (bytes[0] & 0xf0) === 0xb0) {
    handleIncomingMidiHex(hex);
    return;
  }
  state.rxCount++;
  refreshPacketCounts();
  for (const byte of bytes) {
    if (byte === 0xf0) usbFrame = [byte];
    else if (usbFrame && byte === 0xf7) {
      const frame = [...usbFrame, byte];
      usbFrame = null;
      handleUsbFrame(frame);
    } else if (usbFrame && byte < 0x80 && usbFrame.length < 64) usbFrame.push(byte);
    else if (byte < 0xf8) usbFrame = null;
  }
}

function handleIncomingMidiHex(hex) {
  state.rxCount++;
  refreshPacketCounts();
  let bytes = hexStringToBytes(hex);
  if (!bytes.length) return;

  // Handle USB MIDI CC packets directly
  if ((bytes[0] & 0xf0) === 0xb0 && bytes.length >= 3) {
    const [, ccNum, val] = bytes;
    const mod = state.cc?.commands?.modules?.find((m) => m.cc === ccNum);
    if (mod) {
      if (!state.blocks[mod.key]) state.blocks[mod.key] = {};
      state.blocks[mod.key].enabled = val >= 64;
      renderDeck();
    } else if (ccNum === state.cc?.commands?.presetSelect?.cc && val < DEVICE_PRESET_COUNT) {
      state.currentPatch = val;
      renderDeck();
    }
    return;
  }

  // Normalize raw F0...F7 (USB SysEx) to BLE-MIDI offset layout (80 80 F0 ... F7)
  if (bytes[0] === 0xf0) {
    bytes = [0x80, 0x80, ...bytes];
  }
  if (bytes.length < 10) return;

  const b5 = bytes[5];
  const b6 = bytes[6];
  const b7 = bytes[7];
  const b8 = bytes[8];

  if (b5 === 1 && b6 === 5 && bytes.length === 212) {
    parsePatchNames(bytes);
    renderPatchGrid();
  } else if (b5 === 1 && b6 === 5 && b7 === 1 && b8 === 4 && bytes.length === 16) {
    renderDeck();
    renderPatchGrid();
    renderMobileSetlist();
    sendRawPacket(state.sysex.sync_commands.request_snaptones.sysex);
  } else if (b5 === 0 && b6 === 14 && bytes.length === 136) {
    sendRawPacket(state.sysex.sync_commands.request_ir_list.sysex);
  } else if (b5 === 0 && b6 === 4 && bytes.length === 96) {
    sendRawPacket(state.sysex.sync_commands.request_current_patch_number.sysex);
  } else if (b5 === 0 && b6 === 1 && bytes[10] === 4 && bytes[11] === 1 && bytes[12] === 2 && bytes.length === 20) {
    state.currentPatch = (bytes[15] || 0) * 16 + (bytes[16] || 0);
    renderDeck();
    stockBleLater(90, () => sendRawPacket(state.sysex.sync_commands.request_patch_data.sysex));
  } else if (b5 === 0 && b6 === 5 && bytes.length === 212) {
    if (b7 === 0 && b8 === 0) {
      const statusMap = {
        nr:  Boolean((bytes[152] || 0) & 1),
        pre: Boolean((bytes[152] || 0) & 2),
        dst: Boolean((bytes[152] || 0) & 4),
        amp: Boolean((bytes[152] || 0) & 8),
        cab: Boolean((bytes[151] || 0) & 1),
        eq:  Boolean((bytes[151] || 0) & 2),
        mod: Boolean((bytes[151] || 0) & 4),
        dly: Boolean((bytes[151] || 0) & 8),
        rvb: Boolean((bytes[154] || 0) & 1),
        ns:  Boolean((bytes[154] || 0) & 2),
      };
      for (const k of Object.keys(statusMap)) {
        if (!state.blocks[k]) state.blocks[k] = {};
        state.blocks[k].enabled = statusMap[k];
      }
      assignBlockEffect('pre', getEffectId(bytes, 203));
      renderDeck();
    } else if (b7 === 0 && b8 === 1) {
      assignBlockEffect('dst', getEffectId(bytes, 11));
      assignBlockEffect('amp', getEffectId(bytes, 19));
      assignBlockEffect('cab', getEffectId(bytes, 27));
      assignBlockEffect('eq',  getEffectId(bytes, 35));
      assignBlockEffect('mod', getEffectId(bytes, 43));
      assignBlockEffect('dly', getEffectId(bytes, 51));
      assignBlockEffect('rvb', getEffectId(bytes, 59));
      assignBlockEffect('ns',  getEffectId(bytes, 67));
      renderDeck();
    }
  } else if (b5 === 0 && b6 === 5 && b7 === 0 && b8 === 4 && bytes.length === 148) {
    $('sync-progress-lbl').textContent = '동기화 완료';
    renderDeck();
  } else if (b5 === 0 && b6 === 1 && bytes[12] === 2 && bytes[13] === 4 && bytes[14] === 3 && bytes.length === 24) {
    state.currentPatch = (bytes[15] || 0) * 16 + (bytes[16] || 0);
    renderDeck();
    stockBleLater(90, () => sendRawPacket(state.sysex.sync_commands.request_patch_data.sysex));
  }
}

function handleDeviceInput(hex) {
  const mode = state.mode;
  const bytes = hexStringToBytes(hex);
  if (['probe', 'stock-probe', 'frost'].includes(state.protocol)) {
    frostReader.push(bytes, mode === 'ble');
    if (state.protocol === 'frost' || state.protocol === 'probe') {
      state.rxCount++;
      refreshPacketCounts();
      return;
    }
  }
  if (!state.sysex || !['stock', 'stock-probe'].includes(state.protocol)) return;
  if (mode === 'usb') {
    handleUsbMidi(hex);
  } else if (state.protocol === 'stock') {
    handleIncomingMidiHex(hex);
  } else {
    const raw = bytes[0] === 0xf0 ? [0x80, 0x80, ...bytes] : bytes;
    // Match a stock patch-list entry or its indexed end frame, as decoded by the stock reader.
    const stockList = raw[2] === 0xf0 && raw[raw.length - 1] === 0xf7 && raw[5] === 1 && raw[6] === 5
      && (raw.length === 212 || (raw.length === 16 && raw[7] === 1 && raw[8] === 4));
    if (stockList) {
      const applied = activateStockProtocol();
      handleIncomingMidiHex(hex);
      if (!applied) $('sync-progress-lbl').textContent = 'GP-5 순정 펌웨어 확인';
    }
  }
}
