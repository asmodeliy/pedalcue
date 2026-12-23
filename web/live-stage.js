'use strict';

// 7E 1C 01 extends the ten-byte status. Probe once per connection. Older
// pedals reject the extension or ignore it and continue using 7E 1C.
window.frostStage = (() => {
  const notes = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
  let support = null, probeTimer = 0, dirty = false, lastLevel = null, restore = 100;
  let revision = null, lastPitch = null;
  let identity = null, requested = null, attempts = 0, labelTime = 0;
  let pending = null, sending = false, debounce = 0, lastTunerCommand = -Infinity;
  const set = (id, value) => {
    const node = $(id);
    if (node.textContent !== value) node.textContent = value;
  };

  function reset() {
    clearTimeout(probeTimer);
    clearTimeout(debounce);
    debounce = probeTimer = 0;
    support = pending = lastLevel = revision = lastPitch = null;
    clearLabel();
    restore = 100;
    dirty = sending = false;
    lastTunerCommand = -Infinity;
    for (const id of ['live-tuner', 'backing-mix', 'stage-dsp']) $(id).hidden = true;
    $('m-sl-parts-strip').hidden = false;
    state.tunerOn = false;
    $('btn-tuner').classList.remove('active');
    $('btn-tuner').setAttribute('aria-pressed', 'false');
    set('btn-tuner-label', '튜너');
  }

  function fallback() {
    clearTimeout(probeTimer);
    probeTimer = 0;
    support = false;
    window.frostSound?.legacy();
    if (state.protocol === 'frost' && !frostExchange && !frostRecall) sendFrost([126,28]);
  }

  function read() {
    if (support === false || state.instrument !== 'guitar') return sendFrost([126,28]);
    if (support === null && !probeTimer) probeTimer = setTimeout(fallback, 900);
    return sendFrost([126,28,revision !== null ? 3 : 1]);
  }

  function clearLabel() {
    identity = requested = null;
    attempts = 0;
  }

  function readLabel(slot) {
    if (!support || state.linkDelayed || frostRecall || state.instrument !== 'guitar' ||
        state.confirmedPatch !== slot || state.currentPatch !== slot || identity?.slot === slot || attempts >= 3 ||
        (requested === slot && performance.now() - labelTime < 1200)) return;
    if (sendFrost([0x7e,0x2a])) {
      requested = slot;
      attempts++;
      labelTime = performance.now();
    }
  }

  function receiveLabel(data) {
    const [, , ok, slot, a, b] = data;
    if (!support || !ok || frostRecall || requested !== slot || slot !== state.confirmedPatch ||
        slot !== state.currentPatch || a > 20 || b > 16 || data.length !== 6 + a + b ||
        data.slice(6).some(c => c < 32 || c > 126)) return;
    const song = String.fromCharCode(...data.slice(6,6+a)).trim();
    const part = String.fromCharCode(...data.slice(6+a)).trim();
    identity = { slot, song, part, text: [song,part].filter(Boolean).join(' · ') };
    updateStageControls();
  }

  // Compare using the pedal's truncated ASCII alphabet. A physical patch
  // without a stage label is still identified by its slot.
  function conflicts(slot, title, part) {
    if (identity?.slot !== slot || !identity.song) return false;
    const normalized = (text, limit) => String.fromCharCode(...FrostMidi.label(text,limit))
      .toUpperCase().replace(/[^ -Z]/g,'-').trim();
    const localPart = normalized(part,12);
    return identity.song !== normalized(title,20) || Boolean(localPart && identity.part !== localPart);
  }

  function renderPitch(note, cents, ref) {
    const detected = note <= 127 && Math.abs(cents) <= 50;
    const ok = detected && Math.abs(cents) <= 2;
    set('live-note', detected ? notes[note % 12] + (Math.floor(note / 12) - 1) : '—');
    set('live-cents', detected ? (cents > 0 ? '+' : '') + cents + ' ct' : '—');
    set('live-reference', 'A4 · ' + ref + ' Hz');
    set('live-direction', !detected ? '한 줄을 튕겨 주세요' : ok ? '정확해요' : cents < 0 ? '조금 높이세요' : '조금 낮추세요');
    $('live-tuner').dataset.pitch = ok ? 'ok' : detected ? 'adjust' : 'waiting';
    $('live-pointer').hidden = !detected;
    if (detected) $('live-pointer').style.left = (50 + cents) + '%';
  }

  function paintMix(value) {
    $('backing-volume').value = String(value);
    set('backing-value', String(value));
    set('backing-mute', value ? '음소거' : '복원');
    $('backing-mute').setAttribute('aria-pressed', String(value === 0));
  }

  function receive(data) {
    if (data.length === 3 && data[2] === 0 && probeTimer) { fallback(); return; }
    if (data.length === 3 && data[2] === 0 && revision !== null) {
      revision = null;
      return;
    }
    if (data[2] !== 1) return;
    if (data.length === 10 && probeTimer) {
      clearTimeout(probeTimer);
      probeTimer = 0;
      support = false;
      window.frostSound?.legacy();
    }
    if (data.length !== 16) return;
    clearTimeout(probeTimer);
    probeTimer = 0;
    support = true;
    const [flags, note, cents, ref, level, dsp] = data.slice(10);
    const nextRevision = flags & 128 ? (flags >> 3) & 15 : null;
    if (revision !== null && nextRevision !== revision) clearLabel();
    revision = nextRevision;
    const tuning = Boolean(flags & 1);
    const changed = dirty !== Boolean(flags & 2);
    dirty = Boolean(flags & 2);
    $('stage-dsp').hidden = dsp === 255;
    if (dsp !== 255) {
      set('stage-dsp', 'DSP ' + dsp + '%');
      $('stage-dsp').classList.toggle('hot', dsp >= 90);
    }
    $('backing-mix').hidden = level > 100;
    if (level <= 100) {
      set('backing-source', flags & 4 ? 'BT 재생 중' : 'BT 반주');
      if (lastLevel !== level && !sending && pending === null && !$('backing-volume').matches(':active')) {
        lastLevel = level;
        if (level) restore = level;
        paintMix(level);
      }
    }
    // Ignore status packets queued before the local tuner toggle.
    if (performance.now() - lastTunerCommand >= 180 || tuning === state.tunerOn) {
      const opening = tuning && $('live-tuner').hidden;
      $('live-tuner').hidden = !tuning;
      if (opening && state.view === 'setlist') $('screen-scroll').scrollTop = 0;
      $('m-sl-parts-strip').hidden = tuning;
      const pitch = tuning ? (note << 16) | (cents << 8) | ref : null;
      if (tuning && (opening || pitch !== lastPitch)) renderPitch(note, cents - 64, 400 + ref);
      lastPitch = pitch;
      if (tuning !== state.tunerOn) {
        state.tunerOn = tuning;
        renderTuner();
        updateCurrentPresetCaption();
      } else if (changed) renderStageNow();
    }
    if (!tuning && data[4] === 255 && !data[5] && !data[6] && data[9] && !frostExchange) readLabel(data[3]);
    watchStage(state.tunerOn ? 170 : 1800);
  }

  function tunerCommand() {
    if (!support) return;
    lastTunerCommand = performance.now();
    if (!state.tunerOn) {
      $('live-tuner').hidden = true;
      $('m-sl-parts-strip').hidden = false;
    }
    watchStage(200);
  }

  async function flushMix() {
    debounce = 0;
    if (sending || pending === null) return;
    const session = connectionSession;
    sending = true;
    try {
      while (pending !== null) {
        const level = pending;
        pending = null;
        if (state.linkDelayed || frostRecall || window.frostNamWriting?.() || window.frostPresets?.writing()) throw new Error();
        const answer = await FrostUi.ask([0x7e,0x29,level]);
        if (session !== connectionSession) return;
        if (!answer || answer.length !== 4 || answer[2] !== 1 || answer[3] !== level) throw new Error();
        lastLevel = level;
        if (level) restore = level;
      }
    } catch {
      if (session !== connectionSession) return;
      pending = null;
      paintMix(lastLevel);
      toast('반주 음량을 확인하지 못했습니다.');
      watchStage(350);
    } finally {
      if (session === connectionSession) sending = false;
    }
  }

  function change(level, delay) {
    if (lastLevel === null || !support || state.linkDelayed || !Number.isInteger(level) || level < 0 || level > 100) return;
    pending = level;
    paintMix(level);
    clearTimeout(debounce);
    debounce = setTimeout(flushMix, delay);
  }

  function wire() {
    $('backing-volume').addEventListener('input', e => change(Number(e.target.value), 85));
    $('backing-mute').addEventListener('click', () => change(Number($('backing-volume').value) ? 0 : restore, 0));
  }
  return { reset, wire, read, receive, tunerCommand, conflicts, clearLabel, readLabel, receiveLabel,
    label: slot => identity?.slot === slot ? identity.text : '', supported: () => support === true,
    dirty: () => dirty, busy: () => sending || pending !== null };
})();
