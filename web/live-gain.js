'use strict';

// Live gain: read a stage from the pedal, send while dragging, verify, save.

const GAIN_STORE = 'gp5_gain_v1';
const gainUi = { stages: [], selected: 0, preset: null, writing: 0, token: 0, sendTimer: 0, original: new Map() };

function loadGainOverrides() {
  try {
    const saved = JSON.parse(localStorage.getItem(GAIN_STORE));
    return saved && typeof saved === 'object' ? saved : {};
  } catch { return {}; }
}

function saveGainOverride(preset, stage, raw) {
  try {
    const all = loadGainOverrides();
    all[preset] = { type: stage.type, slot: stage.slot, index: stage.gain, model: stage.model, raw };
    localStorage.setItem(GAIN_STORE, JSON.stringify(all));
  } catch {}
}

function clearGainOverride(preset) {
  try {
    const all = loadGainOverrides();
    delete all[preset];
    localStorage.setItem(GAIN_STORE, JSON.stringify(all));
  } catch {}
}

function gainAvailable() {
  return state.protocol === 'frost' && state.instrument === 'guitar' && state.mode !== 'none'
    && !state.linkDelayed && state.recallStatus === 'idle' && state.confirmedPatch === state.currentPatch && state.pendingPatch === null;
}

function setGainStatus(text, note = '') {
  $('gain-reload').hidden = !['읽기 실패', '적용 실패', '복원 실패'].includes(text);
  $('gain-status').textContent = text;
  $('gain-note').textContent = note;
}

// One exchange at a time: the pedal answers a single request, so share the editor's queue.
async function gainExchange(payload) {
  return FrostUi.ask(payload);
}

function renderGainStages() {
  const list = $('gain-stage-list');
  list.replaceChildren(...gainUi.stages.map((stage, idx) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gain-stage';
    button.textContent = FrostGain.describe(stage.type).kind === 'amp' ? `${stage.name} 게인` : `${stage.name} 드라이브`;
    button.setAttribute('aria-pressed', String(idx === gainUi.selected));
    button.addEventListener('click', () => selectGainStage(idx));
    return button;
  }));
}

function showGainValue(stage, raw) {
  const slider = $('gain-slider');
  slider.min = String(stage.min);
  slider.max = String(stage.max);
  slider.step = '1';
  slider.value = String(raw);
  $('gain-value').textContent = FrostGain.format(stage, raw);
}

function gainControls(enabled) {
  for (const id of ['gain-slider', 'gain-down', 'gain-up', 'gain-reset', 'gain-save']) $(id).disabled = !enabled;
  if (!enabled) $('gain-value').textContent = '–';
}

function gainKey(stage) {
  return [gainUi.preset, stage.slot, stage.type, stage.model].join(':');
}

async function selectGainStage(idx, saved = null) {
  gainUi.selected = idx;
  renderGainStages();
  gainControls(false);
  const stage = gainUi.stages[idx];
  if (!stage) return;
  setGainStatus('');
  const token = gainUi.token;
  const current = () => token === gainUi.token && idx === gainUi.selected && gainAvailable();
  const reply = FrostGain.parseSlot(await gainExchange(FrostGain.readSlot(stage.slot)).catch(() => null));
  if (!current()) return;
  if (!reply || reply.slot !== stage.slot || reply.type !== stage.type || !Number.isInteger(reply.values[stage.gain])) {
    setGainStatus('읽기 실패', '페달에서 값을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.');
    return;
  }
  stage.model = stage.type === 33 ? reply.values[0] : null;
  let raw = reply.values[stage.gain];
  const key = gainKey(stage);
  if (!gainUi.original.has(key)) gainUi.original.set(key, raw);
  const status = stage.enabled ? '' : '블록 꺼짐';
  let note = stage.enabled ? '' : '이 블록이 꺼져 있어 소리는 바뀌지 않습니다.';
  if (saved && FrostGain.matchesOverride(saved, stage) && saved.raw !== raw) {
    const ack = await gainExchange(FrostGain.setParam(stage.slot, stage.gain, saved.raw)).catch(() => null);
    if (!current()) return;
    if (FrostGain.acknowledged(ack, 0x15)) raw = saved.raw;
    else {
      setGainStatus('적용 실패', '페달에서 값을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.');
      return;
    }
  } else if (saved && !FrostGain.matchesOverride(saved, stage)) {
    note = '저장된 게인과 블록 또는 모델이 달라 페달 값을 유지했습니다.';
  }
  showGainValue(stage, raw);
  gainControls(true);
  setGainStatus(status, note);
}

async function refreshGainPanel(saved = null) {
  const section = $('stage-gain');
  const available = gainAvailable();
  section.hidden = !available;
  if (!available) return;
  const token = ++gainUi.token;
  gainUi.writing = 0;
  clearTimeout(gainUi.sendTimer);
  gainUi.sendTimer = 0;
  gainControls(false);
  section.dataset.busy = 'true';
  gainUi.preset = state.currentPatch;
  gainUi.stages = [];
  renderGainStages();
  setGainStatus('');
  try {
    const chain = FrostGain.parseChain(await gainExchange([0x7e, 0x18]).catch(() => null));
    if (token !== gainUi.token) return;
    if (!chain) {
      setGainStatus('읽기 실패', '페달에서 값을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.');
      return;
    }
    gainUi.stages = FrostGain.stages(chain);
    if (!gainUi.stages.length) {
      setGainStatus('', '이 프리셋에는 조정할 앰프/드라이브가 없습니다.');
      return;
    }
    const selected = gainUi.stages.findIndex(stage => stage.slot === saved?.slot && stage.type === saved.type);
    await selectGainStage(Math.max(0, selected), saved);
  } finally {
    if (token === gainUi.token) section.dataset.busy = 'false';
  }
}

async function sendGain(raw) {
  const stage = gainUi.stages[gainUi.selected];
  if (!stage || $('gain-slider').disabled || !gainAvailable() || gainUi.preset !== state.currentPatch) return;
  const token = gainUi.token;
  const preset = gainUi.preset;
  const value = FrostGain.clamp(stage, raw);
  showGainValue(stage, value);
  $('gain-save').disabled = true;
  clearTimeout(gainUi.sendTimer);
  gainUi.sendTimer = setTimeout(async () => {
    gainUi.sendTimer = 0;
    if (token !== gainUi.token || !gainAvailable()) return;
    gainUi.writing++;
    try {
      const reply = await gainExchange(FrostGain.setParam(stage.slot, stage.gain, value));
      if (token !== gainUi.token || !gainAvailable()) return;
      if (!FrostGain.acknowledged(reply, 0x15)) {
        if (stage !== gainUi.stages[gainUi.selected] || gainUi.sendTimer || gainUi.writing > 1) return;
        gainControls(false);
        setGainStatus('적용 실패', '페달의 게인 값을 다시 확인하세요.');
        return;
      }
      saveGainOverride(preset, stage, value);
      if (stage !== gainUi.stages[gainUi.selected]) return;
      setGainStatus('적용됨', '곡을 다시 불러와도 이 값이 자동으로 적용됩니다. 페달에 영구 저장하려면 [페달에 저장].');
    } catch (err) {
      if (token === gainUi.token && stage === gainUi.stages[gainUi.selected] && !gainUi.sendTimer && gainUi.writing === 1) {
        gainControls(false);
        setGainStatus('적용 실패', err.message);
      }
    } finally {
      if (token === gainUi.token) {
        gainUi.writing--;
        if (!gainUi.writing && !gainUi.sendTimer && !$('gain-slider').disabled) $('gain-save').disabled = false;
      }
    }
  }, 120);
}

function stepGain(direction) {
  const stage = gainUi.stages[gainUi.selected];
  if (!stage) return;
  const step = Math.max(1, Math.round(stage.scale === 10 ? 5 : 3));
  sendGain(Number($('gain-slider').value) + direction * step);
}

async function resetGain() {
  const stage = gainUi.stages[gainUi.selected];
  const original = stage && gainUi.original.get(gainKey(stage));
  if (original === undefined || !gainAvailable()) return;
  clearTimeout(gainUi.sendTimer);
  gainUi.sendTimer = 0;
  const token = gainUi.token;
  gainControls(false);
  const reply = await gainExchange(FrostGain.setParam(stage.slot, stage.gain, original)).catch(() => null);
  if (token !== gainUi.token) return;
  const ok = FrostGain.acknowledged(reply, 0x15);
  if (ok && FrostGain.matchesOverride(loadGainOverrides()[gainUi.preset], stage)) clearGainOverride(gainUi.preset);
  if (stage !== gainUi.stages[gainUi.selected]) return;
  if (!ok) {
    await selectGainStage(gainUi.selected);
    if (token === gainUi.token) setGainStatus('복원 실패');
    return;
  }
  gainControls(true);
  showGainValue(stage, original);
  setGainStatus('원래 값으로 복원');
}

async function saveGainToPedal() {
  if (!gainAvailable() || gainUi.preset === null || gainUi.sendTimer || gainUi.writing) return;
  const token = gainUi.token;
  const name = patchName(gainUi.preset);
  if (!window.confirm(`현재 소리를 ${patchCode(gainUi.preset)} “${name}”에 덮어써 저장할까요?`)) return;
  const label = FrostMidi.label(name, 16);
  const saved = await FrostTone.editor(gainExchange, { effects: {} }).save(gainUi.preset, label).then(() => true, () => false);
  if (token !== gainUi.token) return;
  if (saved) {
    clearGainOverride(gainUi.preset);
    gainUi.original.clear();
    setGainStatus('페달에 저장됨', '이제 프리셋 자체에 이 게인이 들어 있습니다.');
  } else {
    setGainStatus('저장 실패', '페달이 저장을 거부했습니다. 잠시 뒤 다시 시도하세요.');
  }
}

// Connecting or observing a physical footswitch must never write gain.
function afterRecallGain(preset, requestedByApp) {
  gainUi.original.clear();
  return refreshGainPanel(requestedByApp ? loadGainOverrides()[preset] : null);
}
