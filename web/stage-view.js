'use strict';

// Stage screen, preset grid, song picker.

function updateConnHeader() {
  $('usb-status').textContent = UsbStage.status(state.mode,state.protocol);
  const showAudio = wiredAudioAvailable();
  if (showAudio && $('usb-audio').hidden && state.view === 'settings') setTimeout(() => readWiredAudio(), 300);
  $('usb-audio').hidden = !showAudio;
  if (!showAudio) {
    $('usb-audio-read').disabled = false;
    $('usb-stream-state').hidden = true;
  }
  $('btn-ble-scan').disabled = state.mode === 'usb' || state.bleScanning;
  $('btn-quick-last').disabled = state.mode === 'usb';
  const connected = state.mode !== 'none';
  const knownFirmware = state.protocol === 'stock' || state.protocol === 'frost';
  const checkingFirmware = state.protocol === 'probe' || state.protocol === 'stock-probe';
  const connecting = state.connectionPhase !== 'idle';
  const transport = state.mode === 'ble' ? 'Bluetooth' : 'USB-C';
  const phaseLabel = state.connectionPhase === 'retry' ? '다시 연결 중' : '연결 중';
  $('conn-led').className = `dot-led${state.linkDelayed ? ' warn' : knownFirmware ? ' ok' : connected || connecting ? ' warn' : ''}`;
  const label = state.linkDelayed ? '응답 지연' : knownFirmware ? state.instrument === 'bass' ? `베이스 · ${transport}` : transport : checkingFirmware ? '펌웨어 확인…'
    : connected ? '제어 연결 확인' : connecting ? phaseLabel + '…' : 'GP-5 연결';
  $('conn-mode-badge').textContent = label;
  $('btn-open-connect').setAttribute('aria-label', `GP-5 기기 설정 · ${label}`);
  const description = state.linkDelayed ? '페달 응답 지연' : connected
    ? `${state.connectedName || 'GP-5'} · ${knownFirmware ? `${transport} 연결됨` : `${transport} 확인 중`}`
    : connecting ? phaseLabel + '…' : 'GP-5 연결 대기';
  if ($('connect-description').textContent !== description) $('connect-description').textContent = description;
  $('btn-sync-now').disabled = !connected || checkingFirmware;
  window.frostUi?.refresh();
  $('btn-disconnect').classList.toggle('hidden', !connected && !connecting);
  $('btn-quick-last').classList.toggle('hidden', connected || connecting || !state.lastBleDevice);
  if (state.lastBleDevice) $('quick-last-label').textContent = state.lastBleDevice.name || 'GP-5';
  $('diag-transport').textContent = connected ? transport : '–';
  $('diag-mtu').textContent = state.mtu ? `${state.mtu} B` : '–';
  updateCurrentPresetCaption();
  renderStageNow();
}

function updateCurrentPresetCaption() {
  $('current-preset-caption').textContent = state.tunerOn ? '튜너 작동 중'
    : state.recallStatus === 'loading' ? '프리셋 적용 중'
    : state.recallStatus === 'failed' ? '프리셋 적용 확인 필요'
    : state.pendingPatch !== null ? '연결 후 적용'
    : state.mode === 'none' ? '선택한 프리셋' : '현재 프리셋';
}

function renderDeck() {
  const idx = state.currentPatch;
  $('cur-patch-num').textContent = patchCode(idx);
  $('cur-patch-name').textContent = patchName(idx);
  $('btn-current-preset').setAttribute('aria-label', `${patchCode(idx)} ${patchName(idx)} 프리셋 목록에서 보기`);
  updateCurrentPresetCaption();
  updateStageControls();
  document.querySelectorAll('.preset-item').forEach((row) => {
    row.setAttribute('aria-pressed', String(Number(row.dataset.slot) === idx));
  });
}

function patchCode(idx) {
  return `P${String(idx + 1).padStart(2, '0')}`;
}

function instrumentPresetCount() {
  if (state.instrument === 'bass') return state.bassBank.length;
  return state.protocol === 'frost' ? FrostMidi.presetCount : PRESET_COUNT;
}

function getPatchCategory(idx) {
  if (state.instrument === 'bass') return state.bassBank[idx]?.category;
  if (REHEARSAL_PRESETS.has(idx + 1)) return 'rehearsal';
  if (idx >= 0 && idx <= 11) return 'core';
  if (idx >= 44 && idx <= 49) return 'a2';
  return 'band';
}

function patchName(idx) {
  if (state.instrument === 'bass') return state.bassBank[idx]?.name || `프리셋 ${idx + 1}`;
  const capture = idx >= PRESET_COUNT && state.protocol === 'frost' && installedCaptureName(idx);
  if (capture) return capture;
  const rehearsal = state.protocol !== 'stock' && REHEARSAL_PRESETS.get(idx + 1);
  return (state.protocol !== 'stock' && state.instrument === 'guitar' && window.frostPresets?.name(idx))
    || state.devicePatchNames?.[idx] || state.patchNames[idx] || state.bank[idx]?.name || rehearsal || `프리셋 ${idx + 1}`;
}

function installedCaptureName(idx) {
  for (const song of state.songSetlist) {
    const part = song.parts?.find(part => part.slot === idx + 1 && part.tone?.registration);
    if (part) return `${splitSong(song.song).title} · ${part.label}`;
  }
  return '';
}

function searchText(value) {
  return value.normalize('NFKC').trim().toLocaleLowerCase();
}

function emptyMessage(message) {
  const note = document.createElement('p');
  note.className = 'empty-list';
  note.textContent = message;
  return note;
}

function renderPatchGrid() {
  const q = searchQuery('patch-search');
  const slotQuery = /^(?:p\s*)?(\d+)$/.exec(q);
  const results = [];
  const hasRehearsal = state.instrument === 'guitar' && state.protocol !== 'stock';
  $('patch-filter-rehearsal').hidden = !hasRehearsal;
  if (!hasRehearsal && state.patchCategory === 'rehearsal') return setPatchCategory('all');
  const count = hasRehearsal ? FrostMidi.presetCount : instrumentPresetCount();
  for (let i = 0; i < count; i++) {
    if (state.instrument !== 'bass' && i >= PRESET_COUNT
        && !installedCaptureName(i) && !(hasRehearsal && REHEARSAL_PRESETS.has(i + 1))) continue;
    if (state.patchCategory !== 'all' && state.patchCategory !== getPatchCategory(i)) continue;
    const name = patchName(i);
    const code = patchCode(i);
    if (slotQuery && Number(slotQuery[1]) !== i + 1) continue;
    if (!slotQuery && q && !searchText(`${code} ${name}`).includes(q)) continue;

    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'preset-item';
    row.dataset.slot = String(i);
    row.setAttribute('aria-pressed', String(state.currentPatch === i));
    const id = document.createElement('span');
    id.className = 'slot-number';
    id.textContent = code;
    const title = document.createElement('strong');
    title.textContent = name;
    const arrow = document.createElement('span');
    arrow.className = 'chevron';
    arrow.setAttribute('aria-hidden', 'true');
    row.append(id, title, arrow);
    row.addEventListener('click', () => {
      $('patch-search').blur();
      selectPatch(i, count, getPatchCategory(i) === 'rehearsal' ? { rehearsal: true } : null);
    });
    results.push(row);
  }
  $('patch-count-lbl').textContent = `${results.length}개`;
  $('patch-grid').replaceChildren(...(results.length ? results : [emptyMessage('검색 결과가 없습니다.')]));
}

function searchQuery(id) {
  const query = searchText($(id).value);
  document.querySelector(`[data-clear="${id}"]`).hidden = !$(id).value;
  return query;
}

function setPatchCategory(category) {
  state.patchCategory = category;
  document.querySelectorAll('#patch-cat-tabs .cat-tab').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.cat === category));
  });
  renderPatchGrid();
}

function showCurrentPreset() {
  if (state.currentPatch >= instrumentPresetCount()) {
    switchView('patches');
    toast('현재 슬롯은 연주용 프리셋 범위 밖입니다.');
    return;
  }
  const row = `.preset-item[data-slot="${state.currentPatch}"]`;
  if (!$('patch-grid').querySelector(row)) {
    $('patch-search').value = '';
    setPatchCategory('all');
  }
  switchView('patches');
  $('patch-grid').querySelector(row)?.scrollIntoView({ block: 'center' });
}

function saveMobileSetlist() {
  try {
    if (state.instrument === 'bass') {
      localStorage.setItem('pedalcue_bass_setlist', JSON.stringify(state.songSetlist));
      return;
    }
    localStorage.setItem('gp5_m_song_setlist_v3', JSON.stringify(state.songSetlist));
    localStorage.setItem('gp5_m_complete_bank', '1');
    localStorage.setItem('gp5_m_songs_54_installed', '1');
    localStorage.setItem('gp5_m_rehearsal_installed', '1');
  } catch {}
}

function saveStageSelection() {
  const entry = state.songSetlist[state.slSongIdx];
  const slot = entry.parts[state.slPartIdx].slot;
  try {
    const key = state.instrument === 'bass' ? 'pedalcue_bass_selection' : 'gp5_m_stage_selection';
    localStorage.setItem(key, JSON.stringify({ song: entry.song, slot, part: state.slPartIdx }));
  } catch {}
}

function defaultInstrumentSetlist() {
  return JSON.parse(JSON.stringify(state.instrument === 'bass' ? BASS_SONG_SETLIST : DEFAULT_SONG_SETLIST));
}

function loadBassSetlist() {
  try {
    const saved = JSON.parse(localStorage.getItem('pedalcue_bass_setlist'));
    if (Array.isArray(saved) && saved.length && saved.every(({ song, parts }) =>
      typeof song === 'string' && Array.isArray(parts) && parts.length && parts.every(({ slot, label }) =>
        Number.isInteger(slot) && slot > 0 && slot <= instrumentPresetCount() && typeof label === 'string'))) return saved;
  } catch {}
  return defaultInstrumentSetlist();
}

function setInstrument(instrument) {
  if (state.instrument === instrument) return;
  state.instrument = instrument;
  state.pendingPatch = null;
  state.tunerOn = false;
  const bass = instrument === 'bass';
  state.songSetlist = bass ? loadBassSetlist() : loadMobileSetlist();
  state.favoriteSongs = loadFavoriteSongs(instrument);
  const selection = loadStageSelection(instrument);
  state.slSongIdx = Math.max(0, state.songSetlist.findIndex(({ song }) => song === selection.song));
  const parts = state.songSetlist[state.slSongIdx].parts;
  state.slPartIdx = parts[selection.part]?.slot === selection.slot && Number.isInteger(selection.part)
    ? selection.part : Math.max(0, parts.findIndex(({ slot }) => slot === selection.slot));
  state.currentPatch = parts[state.slPartIdx].slot - 1;
  document.documentElement.dataset.instrument = instrument;
  $('patch-heading').textContent = bass ? '베이스 프리셋' : '프리셋';
  document.querySelectorAll('#patch-cat-tabs [data-instrument]').forEach((button) => {
    button.hidden = button.dataset.instrument !== instrument;
  });
  $('patch-search').value = '';
  setPatchCategory('all');
  setSongFilter(false);
  renderTuner();
  renderMobileSetlist();
  renderDeck();
}

function mSlotTitle(slot) {
  return `${patchCode(slot - 1)} ${patchName(slot - 1)}`;
}

function splitSong(name) {
  const dash = name.indexOf(' — ');
  return dash < 0 ? { artist: '', title: name } : { artist: name.slice(0, dash), title: name.slice(dash + 3) };
}

function saveFavoriteSongs() {
  try {
    const key = state.instrument === 'bass' ? 'pedalcue_bass_favorites' : 'pedalcue_favorite_songs';
    localStorage.setItem(key, JSON.stringify([...state.favoriteSongs]));
  } catch {}
}

function setSongFilter(favoritesOnly) {
  state.favoriteSongsOnly = favoritesOnly;
  $('song-filter-all').setAttribute('aria-pressed', String(!favoritesOnly));
  $('song-filter-favorites').setAttribute('aria-pressed', String(favoritesOnly));
  renderSongPicker();
}

function renderSongPicker() {
  const q = searchQuery('song-search');
  const options = [];
  state.songSetlist.forEach(({ song, parts }, idx) => {
    const favorited = state.favoriteSongs.has(song);
    if (state.favoriteSongsOnly && !favorited) return;
    if (q && !searchText(song).includes(q)) return;
    const { artist, title } = splitSong(song);
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'song-option';
    option.setAttribute('aria-pressed', String(idx === state.slSongIdx));
    const copy = document.createElement('span');
    copy.className = 'song-option-copy';
    const name = document.createElement('strong');
    name.textContent = title;
    const meta = document.createElement('small');
    meta.textContent = [artist, `파트 ${parts.length}개`].filter(Boolean).join(' · ');
    copy.append(name, meta);
    const arrow = document.createElement('span');
    arrow.className = 'chevron';
    arrow.setAttribute('aria-hidden', 'true');
    option.append(copy, arrow);
    option.addEventListener('click', () => {
      $('song-search').blur();
      switchView('setlist');
      activateMobileSongPart(idx, idx === state.slSongIdx ? state.slPartIdx : 0);
      $('screen-scroll').scrollTop = 0;
    });
    const favorite = document.createElement('button');
    favorite.type = 'button';
    favorite.className = 'favorite-song';
    favorite.setAttribute('aria-label', `${title} 즐겨찾기`);
    favorite.setAttribute('aria-pressed', String(favorited));
    favorite.textContent = favorited ? '★' : '☆';
    favorite.addEventListener('click', () => {
      if (favorited) state.favoriteSongs.delete(song);
      else state.favoriteSongs.add(song);
      saveFavoriteSongs();
      renderSongPicker();
      if (state.favoriteSongsOnly) $('song-filter-favorites').focus({ preventScroll: true });
      else $('song-list').querySelector(`[data-song-index="${idx}"] .favorite-song`)?.focus({ preventScroll: true });
    });
    const row = document.createElement('div');
    row.className = 'song-entry';
    row.dataset.songIndex = String(idx);
    row.append(option, favorite);
    options.push(row);
  });
  $('song-count').textContent = `${options.length}곡`;
  const empty = !q && state.favoriteSongsOnly ? '즐겨찾기에 추가한 곡이 없습니다.' : '검색 결과가 없습니다.';
  $('song-list').replaceChildren(...(options.length ? options : [emptyMessage(empty)]));
}

function activateMobileSongPart(sIdx, pIdx) {
  if (!state.songSetlist.length) state.songSetlist = defaultInstrumentSetlist();
  const before = state.slSongIdx;
  const previousPart = state.slPartIdx;
  state.slSongIdx = ((sIdx % state.songSetlist.length) + state.songSetlist.length) % state.songSetlist.length;
  const song = state.songSetlist[state.slSongIdx];
  if (!song.parts?.length) song.parts = [{ label: 'Main', slot: 1 }];
  state.slPartIdx = ((pIdx % song.parts.length) + song.parts.length) % song.parts.length;
  const part = song.parts[state.slPartIdx];
  const labels = { song: splitSong(song.song).title, part: part.label,
    rehearsal: Boolean(part.presetName && REHEARSAL_PRESETS.get(part.slot) === part.presetName) };
  if (!selectPatch(part.slot - 1, DEVICE_PRESET_COUNT, labels)) {
    state.slSongIdx = before;
    state.slPartIdx = previousPart;
    return;
  }
  saveStageSelection();
  if (before !== state.slSongIdx) {
    renderMobileSetlist();
    if (state.view === 'setlist') $('screen-scroll').scrollTop = 0;
  }
}

function adjacentPart(direction) {
  const songs = state.songSetlist;
  let song = state.slSongIdx;
  let part = state.slPartIdx + direction;
  if (part >= songs[song].parts.length) {
    song = (song + 1) % songs.length;
    part = 0;
  } else if (part < 0) {
    song = (song + songs.length - 1) % songs.length;
    part = Math.max(0, songs[song].parts.length - 1);
  }
  return { song, part };
}

function stageConflict(song, part) {
  return Boolean(part && state.protocol === 'frost' && state.confirmedPatch === part.slot - 1 &&
    window.frostStage?.conflicts(part.slot - 1, splitSong(song.song).title, part.label));
}

// A custom setlist can reuse a factory slot for an entirely different song.
// Avoid attaching the factory song's name and demo to that assignment.
function stageToneName(song, part) {
  const idx = part.slot - 1;
  if (state.instrument === 'guitar' && state.protocol !== 'stock' &&
      !DEFAULT_SONG_SETLIST.some(entry => entry.song === song.song && entry.parts.some(p => p.slot === part.slot)) &&
      DEFAULT_SONG_SETLIST.some(entry => entry.parts.some(p => p.slot === part.slot))) {
    return part.presetName || window.frostPresets?.name(idx) || state.devicePatchNames?.[idx] || '';
  }
  return patchName(idx);
}

function updateStageControls() {
  const song = state.songSetlist[state.slSongIdx];
  if (!song?.parts?.length) return;
  const slot = state.currentPatch + 1;
  let matches = song.parts[state.slPartIdx]?.slot === slot;
  if (!matches) {
    const actual = song.parts.findIndex((part) => part.slot === slot);
    if (actual >= 0) {
      state.slPartIdx = actual;
      matches = true;
    }
  }
  if (matches && stageConflict(song, song.parts[state.slPartIdx])) matches = false;
  $('m-sl-parts-strip').querySelectorAll('.part-card').forEach((button, idx) => {
    const status = state.recallStatus === 'loading' && matches && idx === state.slPartIdx;
    const activeSlot = state.protocol === 'frost' && state.recallStatus === 'loading'
      ? state.confirmedPatch : state.currentPatch;
    button.setAttribute('aria-pressed', String(activeSlot !== null && song.parts[idx]?.slot === activeSlot + 1 && !stageConflict(song, song.parts[idx])));
    button.dataset.pending = String(status);
  });
  $('m-sl-pos').textContent = matches ? `${state.slPartIdx + 1} / ${song.parts.length}` : `${song.parts.length}개`;
  $('btn-saved-tone').hidden = !matches || !song.parts[state.slPartIdx]?.tone;
  renderStageNow();
  for (const [key, direction, songLabel, partLabel] of [['prev', -1, '이전 곡', '이전 파트'], ['next', 1, '다음 곡', '다음 파트']]) {
    const step = adjacentPart(direction);
    const destination = state.songSetlist[step.song];
    const crosses = step.song !== state.slSongIdx;
    $(`stage-${key}-label`).textContent = crosses ? songLabel : partLabel;
    $(`stage-${key}-name`).textContent = crosses ? splitSong(destination.song).title : destination.parts[step.part]?.label || '';
    $(`m-sl-${key}`).disabled = state.songSetlist.length === 1 && song.parts.length === 1;
  }
}

function renderStageNow() {
  const song = state.songSetlist[state.slSongIdx];
  const part = song?.parts[state.slPartIdx];
  const conflict = stageConflict(song, part);
  const matches = part?.slot === state.currentPatch + 1;
  const mode = state.linkDelayed ? 'delayed'
    : state.protocol === 'unsupported' || state.recallStatus === 'failed' ? 'unverified'
    : state.recallStatus === 'loading' ? 'applying'
    : state.tunerOn && (state.protocol === 'stock' || state.protocol === 'frost') ? 'tuner'
    : state.pendingPatch !== null ? 'queued'
    : state.protocol === 'probe' || state.protocol === 'stock-probe' ||
      (state.protocol === 'frost' && state.confirmedPatch === null) ? 'checking'
    : state.mode === 'none' ? 'offline' : 'online';
  const status = {
    tuner: 'GP-5 튜너 작동 중',
    queued: '기기 확인 후 적용',
    applying: '프리셋 적용 중',
    delayed: '페달 응답 지연',
    checking: state.protocol === 'frost' ? '현재 톤 확인 중' : '펌웨어 확인 중',
    unverified: '기기 상태 확인 필요',
    offline: state.connectionPhase === 'retry' ? '다시 연결 중' : state.connectionPhase === 'idle' ? 'GP-5 연결 대기' : 'GP-5 연결 중',
    online: conflict ? '페달과 다른 파트' : matches ? '연주 파트' : '셋리스트 외 프리셋',
  }[mode];
  if ($('stage-status').textContent !== status) $('stage-status').textContent = status;
  $('stage-status').dataset.mode = mode === 'online' && conflict ? 'unverified' : mode;
  $('stage-gain').hidden = (mode !== 'online' && mode !== 'delayed') || gainUi.preset !== state.currentPatch;
  $('stage-gain').inert = state.linkDelayed;
  $('backing-mix').inert = state.linkDelayed || mode === 'applying';
  const actual = state.confirmedPatch ?? state.currentPatch;
  const live = state.confirmedPatch !== null && state.protocol === 'frost';
  const requested = state.failedRecall?.patch ?? state.currentPatch;
  const action = $('stage-action');
  const offline = state.mode === 'none';
  const reconnect = mode === 'delayed' && state.mode === 'ble' && state.lastBleDevice?.mac;
  const canEdit = mode === 'online' && live && state.instrument === 'guitar';
  $('stage-live').dataset.mode = mode;
  $('stage-slot').textContent = patchCode(actual);
  const pedalName = live && window.frostStage?.label(actual);
  const assigned = matches && part && actual === part.slot - 1;
  $('stage-part-name').textContent = pedalName || (assigned ? stageToneName(song, part) || part.label : patchName(actual));
  $('stage-part-name').title = $('stage-part-name').textContent;
  $('stage-preset-name').textContent = mode === 'applying' ? `${patchCode(requested)} 전환 중`
    : state.failedRecall ? `${patchCode(requested)} 적용 미확인`
    : mode === 'queued' ? '연결되면 적용됩니다'
    : mode === 'delayed' ? '마지막으로 확인한 톤'
    : live ? (state.tunerOn ? '튜너 작동 중' : (window.frostUi?.unsaved() || window.frostStage?.dirty()) ? '편집 중 · 미저장'
      : pedalName ? '페달에서 확인됨' : '페달 번호 확인됨')
    : '선택한 프리셋';
  action.disabled = mode === 'applying' || mode === 'checking';
  action.textContent = reconnect ? '다시 연결' : offline ? (state.lastBleDevice && state.connectionPhase === 'idle' ? '다시 연결' : '연결 설정')
    : state.failedRecall ? '다시 적용' : canEdit ? '톤 편집' : '상태 확인';
}

function renderMobileSetlist() {
  if (!state.songSetlist.length) state.songSetlist = defaultInstrumentSetlist();
  state.slSongIdx = Math.max(0, Math.min(state.slSongIdx, state.songSetlist.length - 1));
  const song = state.songSetlist[state.slSongIdx];
  if (!song.parts?.length) song.parts = [{ label: 'Main', slot: 1 }];
  state.slPartIdx = Math.max(0, Math.min(state.slPartIdx, song.parts.length - 1));
  const { artist, title } = splitSong(song.song);
  $('stage-artist').textContent = artist;
  $('stage-song').textContent = title;
  $('edit-song-name').textContent = song.song;
  $('btn-open-songs').setAttribute('aria-label', `곡 변경 · ${song.song}`);

  const buttons = song.parts.map((part, idx) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'part-card';
    const storedName = stageToneName(song, part);
    button.setAttribute('aria-label', [part.label, patchCode(part.slot - 1), storedName].filter(Boolean).join(', '));
    const copy = document.createElement('span');
    copy.className = 'part-copy';
    const name = document.createElement('strong');
    name.textContent = part.label;
    const code = document.createElement('small');
    code.className = 'slot-number';
    code.textContent = patchCode(part.slot - 1);
    const tone = document.createElement('small');
    tone.className = 'part-tone';
    if (storedName.toLocaleLowerCase() !== part.label.toLocaleLowerCase()) tone.textContent = storedName;
    const marker = document.createElement('span');
    marker.className = 'part-marker';
    marker.setAttribute('aria-hidden', 'true');
    copy.append(name, tone);
    button.append(code, copy, marker);
    button.addEventListener('click', () => activateMobileSongPart(state.slSongIdx, idx));
    return button;
  });
  const strip = $('m-sl-parts-strip');
  strip.style.setProperty('--parts', Math.min(3,buttons.length));
  strip.replaceChildren(...buttons);
  renderRehearsalShortcuts();
  updateStageControls();
  if (state.view === 'songs') renderSongPicker();
}

function renderRehearsalShortcuts() {
  const section = $('stage-rehearsal');
  const songs = state.instrument === 'guitar' && state.protocol !== 'stock'
    ? REHEARSAL_SONGS.map(({ song }) => state.songSetlist.findIndex((entry) => entry.song === song))
      .filter((idx) => idx >= 0) : [];
  section.hidden = !songs.length;
  if (!songs.length) return;
  $('rehearsal-quick-list').replaceChildren(...songs.map((idx) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rehearsal-song';
    button.textContent = splitSong(state.songSetlist[idx].song).title;
    button.setAttribute('aria-pressed', String(idx === state.slSongIdx));
    button.addEventListener('click', () => activateMobileSongPart(idx, idx === state.slSongIdx ? state.slPartIdx : 0));
    return button;
  }));
}
