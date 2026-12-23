'use strict';

// On beta.10 the idle tuner fields carry level and trim. Both stay in
// the original note/cents ranges so older compact-status readers still work.
window.frostSound = (() => {
  let supported = null, current = null, pending = null, timer = 0, sequence = 0;
  const modal = $('sc-modal');
  const db = v => (v > 0 ? '+' : '') + v + ' dB';
  const reading = v => v ? (v - 64) + ' dBFS' : '연주 대기';

  function paint(on) {
    const btn = $('btn-solo');
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  }

  function reset() {
    sequence++;
    clearTimeout(timer);
    current = supported = pending = null;
    $('sc-open').hidden = true;
    $('btn-solo').textContent = '솔로 부스트';
    paint(false);
    if (modal.open) modal.close();
  }

  function sync() {
    if (!supported) return;
    const live = state.recallStatus !== 'loading' && current && current.slot === state.confirmedPatch && current.slot === state.currentPatch;
    $('sc-open').hidden = !live || state.tunerOn;
    paint(Boolean(live && current.on));
    $('btn-solo').textContent = live && current.on ? `솔로 ${db(current.extra)}` : '스마트 솔로';
    if (!live) return;
    $('sc-reading').textContent = reading(current.level);
    $('sc-trim').textContent = current.level ? db(current.trim) : '—';
  }

  function receive(data) {
    if (state.instrument !== 'guitar' || data[3] !== state.confirmedPatch) return;
    if (data.length !== 16 || (data[10] & 1)) {
      if (current?.slot !== data[3]) current = null;
      sync();
      return;
    }
    const level = 127 - data[11], packed = data[12] - 14;
    if (data[11] === 255 && supported === null) supported = false;
    if (!(data[10] & 128) || level < 0 || level > 64 || packed < 0 || packed >= 72 ||
        (packed >= 9 && packed < 36)) return;
    supported = true;
    current = { slot:data[3], level, trim:packed % 9 - 6, extra:Math.floor(packed / 9) % 4,
      on:packed >= 36, bypass:Boolean(data[7]) };
    if (pending && (pending.slot !== current.slot || current.on === pending.on)) {
      pending = null;
      clearTimeout(timer);
    }
    sync();
  }

  async function toggle() {
    if (supported === false) return false; // legacy amp/cab macro
    if (pending) return true;
    const slot = state.confirmedPatch;
    if (!supported || !current || current.slot !== slot || state.currentPatch !== slot || state.linkDelayed ||
        state.tunerOn || frostRecall || (current.bypass && !current.on)) {
      if (!frostRecall && !frostExchange) readStage();
      toast('페달 연결과 프리셋, 튜너·바이패스 상태를 확인하세요.');
      return true;
    }
    const session = connectionSession, on = !current.on;
    const answer = await FrostUi.ask([126,43,slot,Number(on)]);
    if (session !== connectionSession || state.confirmedPatch !== slot) return true;
    if (answer?.length !== 5 || answer[2] !== 1 || answer[3] !== slot || answer[4] !== Number(on)) {
      toast('솔로 전환을 확인하지 못했습니다.');
      if (!frostRecall && !frostExchange) readStage();
      return true;
    }
    // An accepted command is not a DSP acknowledgement. Re-read the
    // regular status, never optimistically change the button or resend.
    pending = { slot, on };
    let tries = 0;
    const check = () => {
      if (!pending || session !== connectionSession || state.confirmedPatch !== slot || frostRecall) {
        pending = null;
        return;
      }
      if (++tries > 3) {
        pending = null;
        toast('솔로 전환을 확인하지 못했습니다.');
        return;
      }
      timer = setTimeout(check, 450);
      if (!frostExchange) readStage();
    };
    timer = setTimeout(check, 100);
    return true;
  }

  function slots() {
    const rows = new Map();
    for (const song of state.songSetlist) for (const part of song.parts) {
      const idx = part.slot - 1;
      if (!Number.isInteger(idx) || idx < 0 || idx >= 60) continue;
      if (!rows.has(idx)) rows.set(idx, []);
      rows.get(idx).push(splitSong(song.song).title + ' · ' + part.label);
    }
    if (current) {
      const names = rows.get(current.slot) || ['현재 프리셋'];
      rows.delete(current.slot);
      return new Map([[current.slot, names], ...rows]);
    }
    return rows;
  }

  async function refresh() {
    if (!supported || !modal.open) return;
    const token = ++sequence, rows = slots(), result = new Map();
    const list = $('sc-list'), summary = $('sc-summary');
    $('sc-refresh').disabled = true;
    list.replaceChildren();
    summary.textContent = '페달에서 읽는 중';
    try {
      for (const first of new Set([...rows.keys()].map(n => n - n % 20))) {
        const r = await FrostUi.ask([126,44,first]);
        if (token !== sequence || !modal.open) return;
        if (r?.length !== 44 || r[2] !== 1 || r[3] !== first) throw new Error();
        for (let i = 0; i < 20; i++) {
          const level = r[4+i*2], trim = r[5+i*2];
          if (level > 64 || trim > 8) throw new Error();
          result.set(first+i, { level, trim:trim-6 });
        }
      }
      let done = 0;
      for (const [idx, names] of rows) {
        const { level, trim } = result.get(idx);
        if (level) done++;
        const row = document.createElement('div');
        row.className = 'sc-row';
        if (idx === state.confirmedPatch) row.setAttribute('aria-current', 'true');
        const add = (tag, value) => {
          const node = document.createElement(tag);
          node.textContent = value;
          row.append(node);
        };
        add('code', patchCode(idx));
        if (names.length === 1) add('strong', names[0]);
        else {
          const group = document.createElement('details');
          const first = document.createElement('summary');
          first.textContent = names[0] + ' (+' + (names.length - 1) + ')';
          group.append(first);
          for (const name of names.slice(1)) {
            const line = document.createElement('small');
            line.textContent = name;
            group.append(line);
          }
          row.append(group);
        }
        add('span', reading(level));
        add('b', level ? db(trim) : '—');
        list.append(row);
      }
      summary.textContent = `측정 완료 ${done} / ${rows.size}`;
    } catch {
      if (token === sequence) summary.textContent = '측정값을 읽지 못했습니다.';
    } finally {
      if (token === sequence) $('sc-refresh').disabled = false;
    }
  }

  $('sc-open').addEventListener('click', () => { modal.showModal(); refresh(); });
  $('sc-close').addEventListener('click', () => modal.close());
  $('sc-refresh').addEventListener('click', refresh);
  modal.addEventListener('close', () => { sequence++; resumeStageWatch(); });
  return { reset, receive, sync, toggle, legacy() { if (supported === null) supported = false; } };
})();
