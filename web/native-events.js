'use strict';

// Wired connection, screen switching, back button, and events coming from the Android side.

function wiredAudioAvailable() {
  return state.mode === 'usb' && state.protocol === 'frost' && state.instrument === 'guitar';
}

// Read the USB streaming interfaces on demand. Direct monitoring is a
// runtime control, separate from the global preset stored in flash.
async function readWiredAudio(change) {
  const session = connectionSession;
  const toggle = $('usb-direct');
  const refresh = $('usb-audio-read');
  if (!wiredAudioAvailable() || refresh.disabled) return;
  refresh.disabled = toggle.disabled = true;
  $('usb-audio-note').textContent = '페달 응답 확인 중';
  const result = UsbStage.media(await FrostUi.ask(change === undefined ? [126,33] : [126,33,Number(change)]).catch(() => null));
  if (session !== connectionSession) return;
  refresh.disabled = false;
  if (!result || (change !== undefined && result.direct !== change)) {
    $('usb-stream-state').hidden = true;
    $('usb-audio-note').textContent = '페달에서 값을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.';
    return;
  }
  $('usb-stream-state').hidden = false;
  toggle.checked = result.direct;
  toggle.disabled = false;
  $('usb-play').textContent = result.play ? 'PLAY · ON' : 'PLAY · OFF';
  $('usb-record').textContent = result.rec ? 'REC · ON' : 'REC · OFF';
  $('usb-play').classList.toggle('on', result.play);
  $('usb-record').classList.toggle('on', result.rec);
  $('usb-audio-note').textContent = '녹음할 때 기타를 페달 출력으로 바로 듣습니다. 재시작하면 저장한 설정으로 돌아갑니다.';
}

function connectWired(device) {
  if (window.frostNamWriting?.() || window.frostPresets?.writing() || frostExchange || frostRecall || window.frostUi?.editing()) {
    toast('GP-5가 앞선 요청을 처리 중입니다.');
    return;
  }
  UsbStage.select(device.id);
  state.connectionPhase = 'connecting';
  updateConnHeader();
  if (window.GP5Native?.connectUsbById) window.GP5Native.connectUsbById(device.id);
  else window.GP5Native?.connectUsbMidi(device.index);
}

function renderDeviceList(kind) {
  const isBle = kind === 'ble';
  const devices = isBle ? state.bleDevices : state.usbDevices;
  const rows = devices.map((device) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button';
    const title = document.createElement('strong');
    title.textContent = device.name || 'GP-5';
    const arrow = document.createElement('span');
    arrow.className = 'chevron';
    arrow.setAttribute('aria-hidden', 'true');
    button.append(title, arrow);
    const wired = !isBle && state.mode === 'usb' && state.usbId === device.id;
    button.disabled = isBle ? state.mode === 'usb' : wired || !device.inputs || !device.outputs;
    if (wired) button.classList.add('wired-current');
    button.addEventListener('click', () => {
      if (!isBle) { connectWired(device); return; }
      state.connectionPhase = 'connecting';
      updateConnHeader();
      window.GP5Native?.connectBle(device.mac);
    });
    return button;
  });
  const box = $(isBle ? 'ble-list' : 'usb-list');
  box.replaceChildren(...rows);
  if (!isBle) $('usb-status').textContent = UsbStage.status(state.mode,state.protocol);
}

function switchView(name) {
  if (name !== 'setlist' && state.stageFocused) setStageFocus(false);
  const changed = state.view !== name;
  const scroll = $('screen-scroll');
  if (changed) state.scrollOffsets[state.view] = scroll.scrollTop;
  if (changed && state.view === 'settings' && state.manualBleScan) {
    state.manualBleScan = false;
    window.GP5Native?.stopBleScan?.();
  }
  state.view = name;
  if (changed) resumeStageWatch();
  $('app').dataset.view = name;
  document.querySelectorAll('.nav-pill').forEach((button) => {
    const active = button.dataset.view === name;
    button.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('.view').forEach((view) => {
    view.hidden = view.id !== `view-${name}`;
  });
  $('stage-navigation').hidden = name !== 'setlist';
  $('btn-stage-focus').hidden = name !== 'setlist';
  if (name === 'songs') renderSongPicker();
  if (changed) scroll.scrollTop = state.scrollOffsets[name] || 0;
  if (changed && name === 'settings') {
    refreshPacketCounts();
    window.GP5Native?.scanUsbMidi?.();
    if (wiredAudioAvailable()) readWiredAudio();
  }
}

function setStageFocus(enabled) {
  state.stageFocused = enabled;
  $('app').classList.toggle('stage-focused', enabled);
  $('btn-stage-focus').setAttribute('aria-pressed', String(enabled));
  $('btn-stage-focus').textContent = enabled ? '집중 해제' : '집중 모드';
  window.GP5Native?.setStageScreenAwake?.(enabled);
}

window.__gp5Back = () => {
  if (window.frostNamWriting?.() || window.frostPresets?.writing()) return true;
  const sheet = document.querySelector('dialog[open]');
  if (sheet) {
    sheet.close();
    return true;
  }
  if (state.view === 'settings' && !$('btn-return-nam').hidden) {
    $('btn-return-nam').click();
    return true;
  }
  if (state.view !== 'setlist') {
    switchView('setlist');
    return true;
  }
  if (state.stageFocused) {
    setStageFocus(false);
    return true;
  }
  return false;
};

function showUpdateIndicator(available) {
  $('update-dot').classList.toggle('hidden', !available);
  $('tab-settings').setAttribute('aria-label', available ? '설정 · 업데이트 있음' : '설정');
}

// ==================== NATIVE EVENT CALLBACK ====================
window.__gp5NativeEvent = function onNativeEvent(type, payload) {
  const p = payload || {};
  if (type === 'nam') {
    window.__namEvent?.(p);
  } else if (type === 'chatgpt') {
    window.__chatGptEvent?.(p);
  } else if (type === 'keyboard') {
    document.documentElement.classList.toggle('keyboard-open', Boolean(p.visible));
  } else if (type === 'pedal_firmware') {
    UsbStage.firmware(p.state === 'busy');
    $('usb-status').textContent = UsbStage.status(state.mode,state.protocol);
    $('btn-firmware-file').disabled = p.state === 'busy';
    $('btn-firmware-check-usb').disabled = p.state === 'busy';
    $('firmware-status').textContent = p.message || '';
  } else if (type === 'app_update') {
    const button = $('btn-app-update');
    const message = $('app-update-status');
    if (p.state === 'github_connected' || p.state === 'github_disconnected') {
      renderGitHubUpdate(p.state === 'github_connected');
      if (p.state === 'github_disconnected') {
        showUpdateIndicator(false);
        button.classList.add('hidden');
      }
    }
    button.disabled = p.state === 'checking';
    if (p.state === 'available') {
      showUpdateIndicator(true);
      button.textContent = `업데이트 ${p.message} 받기`;
      button.classList.remove('hidden');
      message.textContent = '';
    } else {
      if (p.state === 'current') {
        showUpdateIndicator(false);
        button.classList.add('hidden');
      }
      message.textContent = p.message || '';
      if (p.state === 'error') toast(p.message);
    }
  } else if (type === 'ble_device') {
    const index = state.bleDevices.findIndex((device) => device.mac === p.mac);
    if (index < 0) state.bleDevices.push(p);
    else state.bleDevices[index] = p;
    renderDeviceList('ble');
  } else if (type === 'ble_scan_state') {
    $('btn-ble-scan').textContent = p.scanning ? '검색 중…' : '스캔';
    state.bleScanning = Boolean(p.scanning);
    $('btn-ble-scan').disabled = state.bleScanning || state.mode === 'usb';
  } else if (type === 'ble_status') {
    if (state.mode === 'none' && state.connectionPhase !== 'retry') {
      state.connectionPhase = 'connecting';
      updateConnHeader();
    }
  } else if (type === 'ble_ready') {
    if (state.mode === 'usb') return;
    state.mode = 'ble';
    state.connectionPhase = 'idle';
    state.connectedName = p.name || 'GP-5';
    if (p.mac) state.lastBleDevice = { mac: p.mac, name: state.connectedName };
    state.mtu = p.mtu || 23;
    addLog(`BLE Ready (${state.connectedName}, MTU ${state.mtu})`);
    beginDeviceProtocol();
  } else if (type === 'ble_reconnecting') {
    if (state.mode === 'usb') return;
    if (state.confirmedPatch !== null) state.currentPatch = state.confirmedPatch;
    state.mode = 'none';
    state.connectionPhase = 'retry';
    state.mtu = 0;
    // On reconnect read the pedal first. Never replay an in-flight command
    // whose acknowledgement might have been lost. Offline selections are explicit.
    resetDeviceProtocol();
    updateConnHeader();
    renderDeck();
    $('sync-progress-lbl').textContent = p.reason || 'GP-5 블루투스 다시 연결 중…';
    addLog(`BLE ${p.reason || 'disconnected'}, retrying in ${p.delayMs}ms`);
  } else if (type === 'ble_disconnected') {
    if (state.mode !== 'usb') {
      if (state.confirmedPatch !== null) state.currentPatch = state.confirmedPatch;
      state.mode = 'none';
      state.connectionPhase = 'idle';
      state.mtu = 0;
      resetDeviceProtocol();
      updateConnHeader();
    }
    if (p.reason) toast(p.reason);
    addLog('BLE disconnected');
  } else if (type === 'ble_rx') {
    if (state.mode === 'ble') handleDeviceInput(p.hex);
  } else if (type === 'ble_error' || type === 'usb_error') {
    state.connectionPhase = 'idle';
    updateConnHeader();
    toast(p.message || 'GP-5 연결 오류');
    addLog(`${type}: ${p.message}`);
  } else if (type === 'usb_devices') {
    state.usbDevices = p.devices || [];
    const target = UsbStage.observe(p, $('usb-auto').checked, state.mode === 'none');
    renderDeviceList('usb');
    if (target) connectWired(target);
  } else if (type === 'usb_ready') {
    UsbStage.select(p.id);
    state.devicePatchNames = null;
    state.mode = 'usb';
    state.usbId = p.id;
    renderDeviceList('usb');
    state.connectionPhase = 'idle';
    state.connectedName = p.name || 'GP-5 USB';
    renderDeviceList('ble');
    state.mtu = 0;
    beginDeviceProtocol();
  } else if (type === 'usb_disconnected') {
    if (state.mode === 'usb') {
      state.devicePatchNames = null;
      state.mode = 'none';
      state.usbId = null;
      renderDeviceList('usb');
      renderDeviceList('ble');
      state.connectionPhase = 'idle';
      resetDeviceProtocol();
      updateConnHeader();
      renderDeck();
      renderPatchGrid();
      renderMobileSetlist();
    }
  } else if (type === 'usb_rx') {
    if (state.mode === 'usb') handleDeviceInput(p.hex);
  } else if (type === 'permissions' && !p.granted) {
    toast('GP-5 블루투스를 사용하려면 연결 권한이 필요합니다.');
  }
};
