'use strict';

// What the player can ask the pedal to do: sync, tuner, recall a preset, toggle a block.

function syncDevice() {
  if (state.protocol === 'frost') readStage();
  else if (state.protocol === 'stock') syncStockDevice();
  else if (state.protocol === 'unsupported') beginDeviceProtocol();
}

function stockBleLater(delay, callback) {
  const session = connectionSession;
  setTimeout(() => {
    if (connectionSession === session && state.mode === 'ble'
        && (state.protocol === 'stock' || state.protocol === 'stock-probe')) callback();
  }, delay);
}

function syncStockDevice() {
  if (!state.sysex?.sync_commands) return;
  if (state.mode === 'usb') {
    if (usbRead) return;
    readUsbBank(0x40);
    return;
  }
  if (state.mode !== 'ble') return;
  $('sync-progress-lbl').textContent = '동기화 중...';
  sendRawPacket(state.sysex.sync_commands.start_sync.sysex);
  stockBleLater(110, () => sendRawPacket(state.sysex.sync_commands.request_patch_list.sysex));
}

function showStoredTone(slot) {
  if (state.instrument === 'bass') return;
  const preset = state.bank[slot];
  if (!preset) return;
  state.blocks = Object.fromEntries(Object.entries(preset.blocks).map(([key, block]) => [key, { ...block }]));
  if (state.protocol === 'frost') return; // there the slider is the pedal's master volume
  state.patchVolume = preset.patch_volume;
  $('patch-vol-slider').value = String(state.patchVolume);
  $('patch-vol-val').textContent = String(state.patchVolume);
}

function renderTuner() {
  const button = $('btn-tuner');
  $('btn-tuner-label').textContent = state.tunerOn ? '튜너 종료' : '튜너';
  button.classList.toggle('active', state.tunerOn);
  button.setAttribute('aria-pressed', String(state.tunerOn));
  renderStageNow();
}

function setTuner(enabled) {
  const cc = state.protocol === 'frost' ? 86 : (state.cc?.commands?.tuner?.cc ?? 58);
  if (!sendMidiCC(cc, enabled ? 127 : 0)) return false;
  state.tunerOn = enabled;
  window.frostStage?.tunerCommand();
  renderTuner();
  return true;
}

function selectPatch(patchNum, limit = instrumentPresetCount(), labels = null) {
  const num = Math.max(0, Math.min(limit - 1, patchNum | 0));
  if (state.protocol === 'stock' && labels?.rehearsal) {
    toast('이 합주 프리셋은 오픈 펌웨어에서 사용할 수 있습니다.');
    return false;
  }
  if (state.instrument === 'bass' && num >= instrumentPresetCount()) {
    toast('베이스 프리셋에 등록된 슬롯을 선택하세요.');
    return false;
  }
  if (state.protocol === 'frost' && num >= FrostMidi.presetCount) {
    toast('오픈 펌웨어는 P01–P60을 지원합니다.');
    return false;
  }
  vibrate(14);
  state.currentPatch = num;
  state.soloActive = false;
  state.soloSaved = null;
  $('btn-solo').classList.remove('active');
  $('btn-solo').setAttribute('aria-pressed', 'false');
  showStoredTone(num);
  if (state.protocol !== 'stock' && state.protocol !== 'frost') {
    state.pendingPatch = { patch: num, labels };
    renderDeck();
    return true;
  }

  state.pendingPatch = null;
  if (state.tunerOn) setTuner(false);
  if (state.protocol === 'frost') {
    const request = { patch: num, labels };
    if (frostRecall && !frostRecall.acknowledged && !frostRecall.checking) {
      frostQueuedRecall = request;
      setRecallStatus('loading', `${patchCode(num)} 전환 대기 중…`);
    } else startFrostRecall(request);
    return true;
  }
  renderDeck();
  if (state.mode === 'usb') {
    sendMidiCC(state.cc?.commands?.presetSelect?.cc ?? 0, num);
    scheduleUsbToneRead();
  } else if (state.sysex?.patch_commands?.change_patch) {
    const patchHex = num.toString(16).padStart(2, '0');
    const cmd = state.sysex.patch_commands.change_patch.command_template.replace('{PATCH}', patchHex);
    sendRawPacket(buildGp5Sysex(cmd));
    stockBleLater(140, () => {
      if (state.currentPatch === num) sendRawPacket(state.sysex.sync_commands.request_patch_data.sysex);
    });
  }
  return true;
}

function applyPendingPatch() {
  const pending = state.pendingPatch;
  if (!pending) return false;
  state.pendingPatch = null;
  return selectPatch(pending.patch, DEVICE_PRESET_COUNT, pending.labels);
}

function syncAfterConnect() {
  if (!applyPendingPatch()) syncDevice();
}

function toggleBlock(blockKey, forceState = null) {
  if (state.protocol !== 'stock') return;
  const meta = BLOCK_META[blockKey];
  if (!meta) return;
  vibrate(14);
  const cur = Boolean(state.blocks[blockKey]?.enabled);
  const next = forceState === null ? !cur : Boolean(forceState);
  if (!state.blocks[blockKey]) state.blocks[blockKey] = {};
  state.blocks[blockKey].enabled = next;

  const ccEntry = state.cc?.commands?.modules?.find((m) => m.key === blockKey);
  if (state.mode === 'usb' && ccEntry) {
    sendMidiCC(ccEntry.cc, next ? 127 : 0);
  } else if (state.sysex?.block_commands?.toggle_block) {
    const cmd = state.sysex.block_commands.toggle_block.command_template
      .replace('{EFFECT}', meta.id.toString(16))
      .replace('{STATUS}', next ? '1' : '0');
    sendRawPacket(buildGp5Sysex(cmd));
  }
  renderDeck();
}

function toggleSoloMacro() {
  if (state.protocol === 'frost') { window.frostUi?.solo(); return; }
  if (state.protocol !== 'stock') return;
  vibrate(16);
  state.soloActive = !state.soloActive;
  $('btn-solo').classList.toggle('active', state.soloActive);
  $('btn-solo').setAttribute('aria-pressed', String(state.soloActive));
  if (state.soloActive) {
    state.soloSaved = {
      dst: Boolean(state.blocks.dst?.enabled),
      dly: Boolean(state.blocks.dly?.enabled),
      vol: state.patchVolume,
    };
    const boostVol = Math.min(100, state.patchVolume + 12, Math.round(state.patchVolume * 1.2));
    state.patchVolume = boostVol;
    if ($('patch-vol-slider')) $('patch-vol-slider').value = String(boostVol);
    if ($('patch-vol-val')) $('patch-vol-val').textContent = String(boostVol);
    toggleBlock('dst', true);
    toggleBlock('dly', true);
    sendMidiCC(state.cc?.commands?.patchVolume?.cc ?? 7, boostVol);
    toast('솔로 부스트 켜짐');
  } else if (state.soloSaved) {
    const { dst, dly, vol } = state.soloSaved;
    state.patchVolume = vol;
    if ($('patch-vol-slider')) $('patch-vol-slider').value = String(vol);
    if ($('patch-vol-val')) $('patch-vol-val').textContent = String(vol);
    toggleBlock('dst', dst);
    toggleBlock('dly', dly);
    sendMidiCC(state.cc?.commands?.patchVolume?.cc ?? 7, vol);
    toast('솔로 부스트 해제');
  }
}
