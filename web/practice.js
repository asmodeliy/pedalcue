'use strict';

// Practice player for backing tracks stored on the phone:
// speed, A–B loop with speed ramp, metronome and preset-change cues.
const PracticeLogic = (() => {
  function activeCue(cues, time) {
    let found = null;
    for (const cue of cues) if (cue.time <= time && (!found || cue.time >= found.time)) found = cue;
    return found;
  }
  // Where to jump (or null) when playback reaches the end of the A–B loop.
  function loopJump({ a, b, on }, time) {
    return on && a !== null && b !== null && b - a >= 0.5 && (time >= b || time < a - 0.25) ? a : null;
  }
  const ramped = (rate) => Math.min(1, Math.round((rate + 0.05) * 100) / 100);
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  return { activeCue, loopJump, ramped, clock };
})();

if (typeof module !== 'undefined') module.exports = PracticeLogic;

if (typeof document !== 'undefined') (() => {
  const STORE = 'gp5_practice_v1';
  const loop = { a: null, b: null, on: false, ramp: false };
  const metro = { context: null, timer: 0, next: 0, beat: 0, bpm: 90, taps: [] };
  let cues = [];
  let fileName = '';
  let url = '';
  let lastCue = null;
  const audio = new Audio();
  audio.preservesPitch = true;
  // Optional second stem (e.g. guitar1.m4a next to backing.m4a), kept in step with the backing track.
  const guide = new Audio();
  guide.preservesPitch = true;
  let guideUrl = '';

  function loadGuide(file) {
    if (guideUrl) URL.revokeObjectURL(guideUrl);
    guideUrl = file ? URL.createObjectURL(file) : '';
    if (file) guide.src = guideUrl;
    else { guide.pause(); guide.removeAttribute('src'); }
    $('practice-guide-vol').disabled = !file;
    $('practice-guide-pick').textContent = file ? `가이드: ${file.name}` : '가이드 기타 파일 추가 (선택)';
    if (!file) return;
    guide.playbackRate = audio.playbackRate;
    guide.currentTime = audio.currentTime;
    if (!audio.paused) guide.play().catch(() => {});
  }

  function follow() {
    if (guideUrl && Math.abs(guide.currentTime - audio.currentTime) > 0.08) guide.currentTime = audio.currentTime;
  }

  const saved = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
  function persist() {
    if (!fileName) return;
    try {
      const all = saved();
      all[fileName] = { cues, bpm: metro.bpm, a: loop.a, b: loop.b };
      localStorage.setItem(STORE, JSON.stringify(all));
    } catch {}
  }

  function load(file) {
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(file);
    fileName = file.name;
    audio.src = url;
    const memo = saved()[fileName] || {};
    cues = Array.isArray(memo.cues) ? memo.cues : [];
    loop.a = memo.a ?? null;
    loop.b = memo.b ?? null;
    loop.on = false;
    lastCue = null;
    metro.bpm = memo.bpm || metro.bpm;
    setRate(1);
    loadGuide(null);
    $('practice-title').textContent = fileName;
    paint();
  }

  function setRate(rate) {
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
    guide.defaultPlaybackRate = rate;
    guide.playbackRate = rate;
    $('practice-speed').value = String(Math.round(rate * 100));
    $('practice-speed-val').textContent = `${Math.round(rate * 100)}%`;
  }

  function paint() {
    const ready = Boolean(fileName);
    for (const id of ['practice-play', 'practice-back', 'practice-forward', 'practice-a', 'practice-b', 'practice-loop', 'practice-ramp', 'practice-cue-add', 'practice-seek']) $(id).disabled = !ready;
    $('practice-play').textContent = audio.paused ? '재생' : '일시정지';
    $('practice-a').textContent = loop.a === null ? 'A 지정' : `A ${PracticeLogic.clock(loop.a)}`;
    $('practice-b').textContent = loop.b === null ? 'B 지정' : `B ${PracticeLogic.clock(loop.b)}`;
    $('practice-loop').setAttribute('aria-pressed', String(loop.on));
    $('practice-ramp').setAttribute('aria-pressed', String(loop.ramp));
    $('metro-bpm').value = String(metro.bpm);
    $('metro-toggle').textContent = metro.timer ? '메트로놈 정지' : '메트로놈 시작';
    $('practice-cues').replaceChildren(...cues.map((cue, i) => {
      const row = document.createElement('div');
      row.className = 'library-row';
      const label = document.createElement('strong');
      label.textContent = `${PracticeLogic.clock(cue.time)} → ${patchCode(cue.slot)} ${patchName(cue.slot)}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button small';
      remove.textContent = '삭제';
      remove.addEventListener('click', () => { cues.splice(i, 1); lastCue = null; persist(); paint(); });
      row.append(label, remove);
      return row;
    }));
  }

  audio.addEventListener('play', () => { if (guideUrl) { follow(); guide.play().catch(() => {}); } });
  audio.addEventListener('pause', () => guide.pause());
  audio.addEventListener('seeked', follow);
  audio.addEventListener('timeupdate', () => {
    if (!audio.paused) follow();
    const jump = PracticeLogic.loopJump(loop, audio.currentTime);
    if (jump !== null) {
      audio.currentTime = jump;
      if (loop.ramp) setRate(PracticeLogic.ramped(audio.playbackRate));
      return;
    }
    $('practice-time').textContent = `${PracticeLogic.clock(audio.currentTime)} / ${PracticeLogic.clock(audio.duration || 0)}`;
    if (audio.duration) $('practice-seek').value = String(Math.round((audio.currentTime / audio.duration) * 1000));
    const cue = PracticeLogic.activeCue(cues, audio.currentTime);
    if (cue && cue !== lastCue && !audio.paused && state.currentPatch !== cue.slot) selectPatch(cue.slot);
    lastCue = cue;
  });
  audio.addEventListener('play', paint);
  audio.addEventListener('pause', paint);
  audio.addEventListener('loadedmetadata', () => { $('practice-time').textContent = `0:00 / ${PracticeLogic.clock(audio.duration || 0)}`; });
  audio.addEventListener('ended', () => { if (loop.on && loop.a !== null) { audio.currentTime = loop.a; audio.play(); } });
  audio.addEventListener('error', () => { if (fileName) toast('이 파일은 재생할 수 없습니다.'); });

  function click(time, accent) {
    const osc = metro.context.createOscillator();
    const gain = metro.context.createGain();
    osc.frequency.value = accent ? 1568 : 1046;
    gain.gain.setValueAtTime(0.5, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    osc.connect(gain).connect(metro.context.destination);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  // Clicks are scheduled on the audio clock slightly ahead, so UI work cannot make them drift.
  function schedule() {
    while (metro.next < metro.context.currentTime + 0.12) {
      click(metro.next, metro.beat % 4 === 0);
      metro.next += 60 / metro.bpm;
      metro.beat += 1;
    }
  }

  function toggleMetro() {
    if (metro.timer) {
      clearInterval(metro.timer);
      metro.timer = 0;
    } else {
      metro.context = metro.context || new AudioContext();
      metro.context.resume();
      metro.next = metro.context.currentTime + 0.05;
      metro.beat = 0;
      metro.timer = setInterval(schedule, 25);
      schedule();
    }
    paint();
  }

  function setBpm(value) {
    metro.bpm = Math.max(40, Math.min(240, Math.round(value) || 90));
    persist();
    paint();
  }

  function tapBpm() {
    const now = performance.now();
    if (metro.taps.length && now - metro.taps[metro.taps.length - 1] > 2000) metro.taps = [];
    metro.taps = [...metro.taps, now].slice(-5);
    if (metro.taps.length > 1) setBpm(60000 / ((now - metro.taps[0]) / (metro.taps.length - 1)));
  }

  function stop() {
    audio.pause();
    if (metro.timer) toggleMetro();
  }

  $('btn-practice').addEventListener('click', () => { paint(); $('practice-modal').showModal(); });
  $('btn-close-practice').addEventListener('click', () => $('practice-modal').close());
  $('practice-modal').addEventListener('close', stop);
  $('practice-pick').addEventListener('click', () => $('practice-file').click());
  $('practice-file').addEventListener('change', () => { const file = $('practice-file').files[0]; if (file) load(file); });
  $('practice-guide-pick').addEventListener('click', () => { if (fileName) $('practice-guide-file').click(); else toast('반주 파일을 먼저 고르세요.'); });
  $('practice-guide-file').addEventListener('change', () => { const file = $('practice-guide-file').files[0]; if (file) loadGuide(file); });
  $('practice-mr-vol').addEventListener('input', () => { audio.volume = Number($('practice-mr-vol').value) / 100; });
  $('practice-guide-vol').addEventListener('input', () => { guide.volume = Number($('practice-guide-vol').value) / 100; });
  $('practice-play').addEventListener('click', () => (audio.paused ? audio.play() : audio.pause()));
  $('practice-back').addEventListener('click', () => { audio.currentTime = Math.max(0, audio.currentTime - 5); });
  $('practice-forward').addEventListener('click', () => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5); });
  $('practice-seek').addEventListener('input', () => { if (audio.duration) { loop.on = false; audio.currentTime = (Number($('practice-seek').value) / 1000) * audio.duration; paint(); } });
  $('practice-speed').addEventListener('input', () => setRate(Number($('practice-speed').value) / 100));
  $('practice-a').addEventListener('click', () => { loop.a = audio.currentTime; if (loop.b !== null && loop.b <= loop.a) loop.b = null; persist(); paint(); });
  $('practice-b').addEventListener('click', () => { loop.b = audio.currentTime; if (loop.a !== null && loop.b - loop.a >= 0.5) loop.on = true; persist(); paint(); });
  $('practice-loop').addEventListener('click', () => { loop.on = !loop.on && loop.a !== null && loop.b !== null; paint(); });
  $('practice-ramp').addEventListener('click', () => { loop.ramp = !loop.ramp; paint(); });
  $('practice-cue-add').addEventListener('click', () => {
    cues = [...cues, { time: Math.floor(audio.currentTime * 10) / 10, slot: state.currentPatch }].sort((x, y) => x.time - y.time);
    persist();
    paint();
  });
  $('metro-toggle').addEventListener('click', toggleMetro);
  $('metro-bpm').addEventListener('change', () => setBpm(Number($('metro-bpm').value)));
  $('metro-tap').addEventListener('click', tapBpm);
})();
