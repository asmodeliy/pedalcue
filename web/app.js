'use strict';

// Wires the page and starts it. Loaded after the other screen scripts.

async function loadAssetJson(name) {
  if (window.GP5Native?.readAsset) {
    const txt = window.GP5Native.readAsset(name);
    if (txt) return JSON.parse(txt);
  }
  const res = await fetch(name);
  return res.json();
}

function renderGitHubUpdate(connected) {
  $('github-update-state').textContent = connected ? 'GitHub 앱 내 업데이트 연결됨' : '브라우저에서 GitHub 릴리스를 받을 수 있습니다.';
  $('github-update-clear').hidden = !connected;
}

function wireEvents() {
  window.frostStage?.wire();
  $('diag-counts').closest('details').addEventListener('toggle', () => {
    refreshPacketCounts();
    const box = $('log-box');
    if (box.closest('details').open) box.scrollTop = box.scrollHeight;
  });
  document.addEventListener('visibilitychange', resumeStageWatch);
  $('settings-firmware').hidden = !window.GP5Native?.pickGp5Firmware;
  $('btn-firmware-check-usb').hidden = !window.GP5Native?.checkGp5FirmwareUsb;
  $('btn-firmware-check-usb').addEventListener('click', () => window.GP5Native?.checkGp5FirmwareUsb?.());
  $('btn-firmware-file').addEventListener('click', () => window.GP5Native?.pickGp5Firmware?.());
  document.querySelectorAll('.nav-pill').forEach((button) => {
    button.addEventListener('click', () => switchView(button.dataset.view));
  });
  for (const id of ['edit-modal', 'nam-modal', 'guitar-modal', 'tone-modal', 'library-modal', 'practice-modal']) {
    const sheet = $(id);
    sheet.addEventListener('click', (event) => {
      if (event.target !== sheet) return;
      const bounds = sheet.getBoundingClientRect();
      if (event.clientY < bounds.top || event.clientX < bounds.left || event.clientX > bounds.right) sheet.close();
    });
  }

  $('btn-open-songs').addEventListener('click', () => switchView('songs'));
  $('btn-stage-focus').addEventListener('click', () => setStageFocus(!state.stageFocused));
  $('stage-action').addEventListener('click', () => {
    if (state.mode === 'none') {
      if (state.lastBleDevice && state.connectionPhase === 'idle') $('btn-quick-last').click();
      else $('btn-open-connect').click();
    } else if (state.linkDelayed && state.mode === 'ble' && state.lastBleDevice?.mac) {
      if (frostExchange || frostRecall || window.frostUi?.editing() || window.frostNamWriting?.() || window.frostPresets?.writing()) {
        toast('GP-5가 앞선 요청을 처리 중입니다.');
        return;
      }
      state.mode = 'none';
      resetDeviceProtocol();
      $('btn-quick-last').click();
    } else if (state.failedRecall) {
      selectPatch(state.failedRecall.patch, DEVICE_PRESET_COUNT, state.failedRecall.labels);
    } else if ($('stage-live').dataset.mode === 'online' && state.protocol === 'frost' && state.instrument === 'guitar') {
      $('btn-tone-edit').click();
    } else syncDevice();
  });
  $('btn-current-preset').addEventListener('click', showCurrentPreset);
  const openEditor = () => {
    renderSetlistEditor();
    $('setlist-editor-status').textContent = '';
    $('edit-modal').showModal();
  };
  $('btn-edit-stage').addEventListener('click', openEditor);
  $('gain-slider').addEventListener('input', (event) => sendGain(Number(event.target.value)));
  $('gain-down').addEventListener('click', () => stepGain(-1));
  $('gain-up').addEventListener('click', () => stepGain(1));
  $('gain-reload').addEventListener('click', () => refreshGainPanel());
  $('gain-reset').addEventListener('click', resetGain);
  $('gain-save').addEventListener('click', saveGainToPedal);
  $('btn-edit-setlist').addEventListener('click', openEditor);
  $('btn-next-song').addEventListener('click', () => {
    if (state.songSetlist.length) activateMobileSongPart((state.slSongIdx + 1) % state.songSetlist.length, 0);
  });
  $('btn-add-current').addEventListener('click', () => {
    const song = state.songSetlist[state.slSongIdx];
    if (!song) return;
    song.parts.push({ label: patchName(state.currentPatch).slice(0, 24), slot: state.currentPatch + 1 });
    state.slPartIdx = song.parts.length - 1;
    commitSetlistEdit('지금 프리셋을 파트로 추가했습니다.');
    toast('파트를 추가했습니다');
  });
  $('btn-close-edit').addEventListener('click', () => $('edit-modal').close());
  document.querySelectorAll('input[type="search"]').forEach((input) => {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) input.blur();
    });
  });
  for (const [list, search] of [['song-list', 'song-search'], ['patch-grid', 'patch-search']]) {
    $(list).addEventListener('pointerdown', (event) => {
      // Keep the keyboard from moving the row before its tap becomes a click.
      if (document.activeElement === $(search) && event.target.closest('button')) event.preventDefault();
    });
  }
  document.querySelectorAll('.clear-search').forEach((button) => {
    button.addEventListener('click', () => {
      const input = $(button.dataset.clear);
      input.value = '';
      input.focus();
      input.dispatchEvent(new Event('input'));
    });
  });
  $('song-search').addEventListener('input', renderSongPicker);
  $('song-filter-all').addEventListener('click', () => setSongFilter(false));
  $('song-filter-favorites').addEventListener('click', () => setSongFilter(true));

  $('btn-app-update').addEventListener('click', () => window.GP5Native?.installUpdate?.());
  $('btn-check-update').addEventListener('click', () => window.GP5Native?.checkForUpdate?.());
  $('btn-update-github').addEventListener('click', () => window.GP5Native?.openReleasePage?.());
  $('github-update-clear').addEventListener('click', () => window.GP5Native?.clearGitHubUpdateToken?.());
  $('github-update-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const field = $('github-update-token');
    window.GP5Native?.setGitHubUpdateToken?.(field.value);
    field.value = '';
  });
  renderGitHubUpdate(Boolean(window.GP5Native?.hasGitHubUpdateToken?.()));
  $('btn-open-connect').addEventListener('click', () => {
    switchView('settings');
    $('screen-scroll').scrollTop = 0;
  });
  $('btn-quick-last').addEventListener('click', () => {
    if (!state.lastBleDevice) return;
    state.connectionPhase = 'connecting';
    updateConnHeader();
    window.GP5Native?.connectBle(state.lastBleDevice.mac);
  });
  $('btn-ble-scan').addEventListener('click', () => {
    state.bleDevices = [];
    state.manualBleScan = true;
    renderDeviceList('ble');
    window.GP5Native?.startBleScan?.();
  });
  $('usb-audio-read').addEventListener('click', () => readWiredAudio());
  $('usb-direct').addEventListener('change', e => readWiredAudio(e.target.checked));
  $('usb-auto').checked = localStorage.getItem('usb-auto') !== 'off';
  $('usb-auto').addEventListener('change', () => {
    const on = $('usb-auto').checked;
    localStorage.setItem('usb-auto', on ? 'on' : 'off');
    if (on) { UsbStage.select(null); window.GP5Native?.scanUsbMidi?.(); }
  });
  $('btn-usb-scan').addEventListener('click', () => window.GP5Native?.scanUsbMidi?.());
  $('btn-sync-now').addEventListener('click', syncDevice);

  $('btn-patch-prev').addEventListener('click', () => selectPatch((state.currentPatch + instrumentPresetCount() - 1) % instrumentPresetCount()));
  $('btn-patch-next').addEventListener('click', () => selectPatch((state.currentPatch + 1) % instrumentPresetCount()));
  $('patch-search').addEventListener('input', renderPatchGrid);

  $('btn-tuner').addEventListener('click', () => {
    if (!setTuner(!state.tunerOn)) {
      toast('튜너를 사용하려면 GP-5를 연결하세요.');
      return;
    }
    vibrate();
    updateCurrentPresetCaption();
  });
  $('btn-ctl').addEventListener('click', () => {
    if (state.protocol === 'frost') { window.frostUi?.ctl(); return; }
    if (state.protocol !== 'stock') return;
    vibrate(14);
    sendMidiCC(state.cc?.commands?.ctl?.cc ?? 69, 127);
  });
  $('btn-solo').addEventListener('click', toggleSoloMacro);

  $('m-sl-prev').addEventListener('click', () => stepMobileSetlist(-1));
  $('m-sl-next').addEventListener('click', () => stepMobileSetlist(1));
  $('m-sl-add').addEventListener('click', () => {
    const song = state.songSetlist[state.slSongIdx];
    const slot = state.currentPatch + 1;
    if (slot > instrumentPresetCount()) {
      toast('연주용 프리셋을 먼저 선택하세요.');
      return;
    }
    song.parts.push({ label: patchName(slot - 1), slot });
    commitSetlistEdit('파트를 추가했습니다.');
    $('m-sl-list').lastElementChild?.querySelector('input')?.focus();
  });
  $('edit-song-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('edit-song-input').value.trim();
    if (!name) return;
    const song = state.songSetlist[state.slSongIdx];
    if (state.songSetlist.some((entry) => entry !== song && searchText(entry.song) === searchText(name))) {
      $('setlist-editor-status').textContent = '같은 이름의 곡이 있습니다.';
      return;
    }
    if (state.favoriteSongs.delete(song.song)) {
      state.favoriteSongs.add(name);
      saveFavoriteSongs();
    }
    song.song = name;
    commitSetlistEdit('곡 이름을 저장했습니다.');
  });
  $('edit-song-delete').addEventListener('click', () => {
    const song = state.songSetlist[state.slSongIdx];
    if (state.songSetlist.length <= 1 || !window.confirm(`“${song.song}”을 셋리스트에서 삭제할까요?`)) return;
    if (state.favoriteSongs.delete(song.song)) saveFavoriteSongs();
    state.songSetlist.splice(state.slSongIdx, 1);
    state.slPartIdx = 0;
    commitSetlistEdit('곡을 삭제했습니다.');
  });
  $('m-sl-song-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const field = $('m-sl-new-song');
    const name = field.value.trim();
    if (!name) return;
    if (state.songSetlist.some(({ song }) => searchText(song) === searchText(name))) {
      $('setlist-editor-status').textContent = '같은 이름의 곡이 있습니다.';
      return;
    }
    const slot = state.currentPatch + 1;
    if (slot > instrumentPresetCount()) {
      toast('연주용 프리셋을 먼저 선택하세요.');
      return;
    }
    state.songSetlist.push({ song: name, parts: [{ label: 'Main', slot }] });
    state.slSongIdx = state.songSetlist.length - 1;
    state.slPartIdx = 0;
    field.value = '';
    saveMobileSetlist();
    renderMobileSetlist();
    $('edit-modal').close();
    switchView('setlist');
    saveStageSelection();
    $('screen-scroll').scrollTop = 0;
    toast('셋리스트에 곡을 추가했습니다.');
  });
  document.querySelectorAll('#patch-cat-tabs .cat-tab').forEach((button) => {
    button.addEventListener('click', () => setPatchCategory(button.dataset.cat));
  });

  $('patch-vol-slider').addEventListener('input', () => {
    if (state.protocol !== 'stock' && state.protocol !== 'frost') return;
    const value = Number($('patch-vol-slider').value);
    state.patchVolume = value;
    $('patch-vol-val').textContent = String(value);
    if (state.protocol === 'frost') window.frostUi?.volume(value);
    else sendMidiCC(state.cc?.commands?.patchVolume?.cc ?? 7, value);
  });

  $('chk-auto-reconnect').addEventListener('change', () => {
    const enabled = $('chk-auto-reconnect').checked;
    window.GP5Native?.setAutoReconnect?.(enabled);
    if (!enabled && state.connectionPhase === 'retry') {
      state.connectionPhase = 'idle';
      updateConnHeader();
    }
  });
  $('btn-disconnect').addEventListener('click', () => {
    if (state.tunerOn && state.mode !== 'none') setTuner(false);
    window.GP5Native?.disconnectBle?.();
    window.GP5Native?.disconnectUsbMidi?.();
    state.usbId = null;
    state.pendingPatch = null;
    state.mode = 'none';
    state.connectionPhase = 'idle';
    resetDeviceProtocol();
    renderDeviceList('usb');
    renderDeviceList('ble');
    updateConnHeader();
  });
  $('btn-clear-log').addEventListener('click', () => $('log-box').replaceChildren());
}

// A static line engraving, independent of the audio stream.
function drawStageArt() {
  const art = document.querySelector('.signal-art');
  for (let i = 0; i < 23; i += 1.8) {
    const line = document.createElementNS(art.namespaceURI,'path');
    line.setAttribute('d', 'M0 ' + (50+i) + ' C45 ' + (16+i*2) + ' 54 ' + (123-i*3) +
      ' 87 ' + (57-i*1.7) + ' S130 ' + (100-i*3.5) + ' 161 ' + (56+i*1.4) + ' S186 ' + (3+i*2.8) + ' 212 53');
    art.appendChild(line);
  }
}

async function init() {
  drawStageArt();
  try {
    state.sysex = await loadAssetJson('gp5_sysex.json');
    state.cc = await loadAssetJson('gp5_cc.json');
    state.bank = await loadAssetJson('gp5_stage_bank.json');
    state.bassBank = await loadAssetJson('bass-bank.json');
  } catch (err) {
    toast(`프로토콜 정의 파일 로드 실패: ${err.message}`);
  }
  wireEvents();
  saveMobileSetlist();
  showStoredTone(state.currentPatch);
  renderDeck();
  renderPatchGrid();
  renderMobileSetlist();
  updateConnHeader();
  switchView('setlist');

  try {
    $('chk-auto-reconnect').checked = window.GP5Native?.getAutoReconnect?.() ?? true;
    const last = JSON.parse(window.GP5Native?.getLastDeviceJson?.() || '{}');
    if (last.mac) {
      state.lastBleDevice = last;
      updateConnHeader();
    }
    window.GP5Native?.onDeckReady?.();
    // Give an attached USB pedal first chance to open without a BLE prompt.
    setTimeout(() => {
      if (state.mode === 'none' && state.connectionPhase === 'idle' &&
          window.GP5Native?.hasBlePermissions && !window.GP5Native.hasBlePermissions()) {
        window.GP5Native.requestBlePermissions();
      }
    }, 1200);
  } catch {}
}

init();
