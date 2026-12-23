'use strict';

// Full live editing for Frost presets, the same wire commands the official
// Frost editor uses (vendor/frost/web/live.js). Pure logic: `ask(payload)` returns
// the pedal's reply payload or null, so everything here runs under node tests.
const FrostTone = (() => {
  const EMPTY = 255;
  const CABINET = 3;
  const DELAY_CATEGORY = 2;
  const PRESETS = 60;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const ok = (reply, command) => !!reply && reply[0] === 0x7e && reply[1] === command && reply[2] === 1;

  function parseChain(data) {
    if (!data || data[0] !== 0x7e || data[1] !== 0x18) return null;
    const count = data.length >= 37 && (data.length - 10) % 3 === 0 ? (data.length - 10) / 3 : 6;
    if (data.length < 3 + 3 * count + 5) return null;
    const at = 3 + 3 * count;
    return {
      ready: !!data[2],
      count,
      types: Array.from(data.slice(3, 3 + count)),
      order: Array.from(data.slice(3 + count, 3 + 2 * count)),
      enabled: Array.from(data.slice(3 + 2 * count, at)).map(Boolean),
      editable: !!data[at + 4],
    };
  }

  function parseSlot(data) {
    if (!data || data[0] !== 0x7e || data[1] !== 0x14 || data[2] !== 1 || data.length < 24) return null;
    const values = [];
    for (let i = 0; i < Math.min(data[7], 8); i += 1) {
      const raw = data[8 + 2 * i] | (data[9 + 2 * i] << 8);
      values.push(raw > 0x7fff ? raw - 0x10000 : raw);
    }
    return { slot: data[3], type: data[4], enabled: !!data[5], values };
  }

  function formatValue(param, raw) {
    if (param.labels) return param.labels[raw - param.min] ?? String(raw);
    const value = raw / param.scale;
    const digits = param.scale >= 100 ? 2 : param.scale >= 10 ? 1 : 0;
    const unit = { DB: ' dB', HZ: ' Hz', MS: ' ms' }[String(param.unit || '').toUpperCase()]
      ?? (param.unit ? ` ${param.unit.toLowerCase()}` : '');
    return value.toFixed(digits) + unit;
  }

  const clamp = (param, raw) => Math.min(param.max, Math.max(param.min, Math.round(raw)));

  function trimNamBand(eq, band, catalog) {
    const param = catalog.effects[33].params[3 + band];
    return eq.map((value, i) => i === band ? clamp(param, value - param.scale) : value);
  }

  // Blocks in signal order, empty ones last.
  function blocks(chain) {
    const ordered = chain.order.filter((slot) => slot < chain.count);
    for (let slot = 0; slot < chain.count; slot += 1) if (!ordered.includes(slot)) ordered.push(slot);
    const row = (slot) => ({ slot, type: chain.types[slot], enabled: chain.enabled[slot] });
    return [...ordered.filter((s) => chain.types[s] !== EMPTY), ...ordered.filter((s) => chain.types[s] === EMPTY)].map(row);
  }

  // New order[position] = slot after moving `slot` one step among the used blocks.
  function movedOrder(chain, slot, direction) {
    const order = blocks(chain).map((block) => block.slot);
    const from = order.indexOf(slot);
    const to = from + (direction < 0 ? -1 : 1);
    if (from < 0 || to < 0 || to >= order.length || chain.types[order[to]] === EMPTY) return null;
    [order[from], order[to]] = [order[to], order[from]];
    return order;
  }

  function editor(ask, catalog, { delay = sleep, now = Date.now } = {}) {
    const effect = (type) => catalog.effects[type] || null;

    async function chain() {
      const parsed = parseChain(await ask([0x7e, 0x18]));
      if (!parsed) throw new Error('페달의 이펙트 체인을 읽지 못했습니다.');
      return parsed;
    }

    // The pedal rebuilds its DSP after a type or order change; wait until it takes edits again.
    async function settled(timeout = 4000) {
      const until = now() + timeout;
      for (;;) {
        const current = await chain();
        if (current.ready && current.editable) return current;
        if (now() >= until) throw new Error('페달이 아직 바쁩니다. 튜너나 저장 화면을 닫고 다시 시도하세요.');
        await delay(60);
      }
    }

    async function slot(index) {
      const parsed = parseSlot(await ask([0x7e, 0x14, index]));
      if (!parsed) throw new Error('블록 값을 읽지 못했습니다.');
      return parsed;
    }

    async function send(payload, message) {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const reply = await ask(payload);
        if (ok(reply, payload[1])) return;
        if (!reply) break;
        await delay(80);
      }
      throw new Error(message);
    }

    const setParam = (s, p, raw) => {
      const value = raw & 0xffff;
      return send([0x7e, 0x15, s, p, value & 0xff, value >> 8], '페달이 값을 받지 않았습니다.');
    };

    const setEnabled = (s, on) => send([0x7e, 0x16, s, on ? 1 : 0], '블록을 켜고 끄지 못했습니다.');

    async function setType(s, type) {
      await send([0x7e, 0x17, s, type], '페달이 이펙트 변경을 받지 않았습니다.');
      const after = await settled();
      if (after.types[s] !== type) {
        throw new Error('페달 DSP 용량을 넘어 이 이펙트를 넣을 수 없습니다. 무거운 블록(NAM, 하이게인 앰프, 리버브)을 먼저 빼세요.');
      }
      return after;
    }

    async function setOrder(order) {
      await send([0x7e, 0x1f, ...order], '순서를 바꾸지 못했습니다.');
      return settled();
    }

    async function cab(s) {
      const data = await ask([0x7e, 0x19, s]);
      if (!data || data.length !== 25 || !data[2]) return null;
      const name = String.fromCharCode(...data.slice(8, 24)).replace(/\0[\s\S]*$/, '');
      return { number: data[4], name };
    }

    const setCab = (s, number) => send([0x7e, 0x1a, s, number], '캐비닛을 바꾸지 못했습니다.');

    // Save the live sound to a preset and wait until the pedal has really written it.
    async function save(index, label, { timeout = 20000 } = {}) {
      if (!Number.isInteger(index) || index < 0 || index >= PRESETS) throw new Error('프리셋 번호는 P01–P60입니다.');
      const reply = await ask([0x7e, 0x20, index, ...label.slice(0, 16)]);
      if (!ok(reply, 0x20)) throw new Error('페달이 저장을 시작하지 않았습니다. 잠시 뒤 다시 시도하세요.');
      const until = now() + timeout;
      do {
        await delay(150);
        const status = await ask([0x7e, 0x20]);
        if (status && status.length >= 6 && status[2] === 1 && !status[3]) {
          if (status[4]) throw new Error('페달이 프리셋을 쓰지 못했습니다. 다시 저장해 주세요.');
          return;
        }
      } while (now() < until);
      throw new Error('저장이 끝났는지 확인하지 못했습니다. 프리셋을 다시 불러와 확인하세요.');
    }

    // Build a whole tone on the pedal from {chain:[{type, params:{NAME: raw}, enabled?}]}.
    // Nothing is written to flash: the player listens first and saves if they like it.
    async function applyTone(tone, onProgress = () => {}) {
      let current = await settled();
      if (tone.chain.length > current.count) throw new Error('이 톤은 블록 수가 더 많은 펌웨어가 필요합니다.');
      if (tone.chain.filter(block => block.type === 33).length > 1) throw new Error('NAM은 한 번에 하나만 연주됩니다.');
      for (const block of tone.chain) {
        if (!effect(block.type)) throw new Error(`알 수 없는 이펙트 ${block.type}`);
      }
      const wanted = Array.from({ length: current.count }, (_, i) => tone.chain[i]?.type ?? EMPTY);
      // Free every slot that changes first, so the DSP budget never holds old and new together.
      for (let i = 0; i < current.count; i += 1) {
        if (current.types[i] !== wanted[i] && current.types[i] !== EMPTY) current = await setType(i, EMPTY);
      }
      if (current.order.some((s, i) => s !== i)) {
        current = await setOrder(Array.from({ length: current.count }, (_, i) => i));
      }
      for (let i = 0; i < tone.chain.length; i += 1) {
        const block = tone.chain[i];
        const info = effect(block.type);
        onProgress(i + 1, tone.chain.length, info.name);
        if (current.types[i] !== block.type) current = await setType(i, block.type);
        const before = await slot(i);
        if (before.slot !== i || before.type !== block.type) throw new Error('블록 값을 읽지 못했습니다.');
        for (let p = 0; p < info.params.length && p < 8; p += 1) {
          const param = info.params[p];
          const target = clamp(param, block.params?.[param.name] ?? param.initial);
          if (before.values[p] !== target) await setParam(i, p, target);
        }
        if (block.type === CABINET && block.cab != null && (await cab(i))?.number !== block.cab) {
          await setCab(i, block.cab);
        }
        if (before.enabled !== (block.enabled !== false)) await setEnabled(i, block.enabled !== false);
      }
    }

    // Lead boost: raise the output level of the amp (or cabinet) and bring in the delay.
    async function soloOn(amount = 12) {
      const current = await settled();
      const used = blocks(current).filter((block) => block.type !== EMPTY);
      const levelOf = (type) => effect(type)?.params.findIndex((p) => p.name === 'LEVEL') ?? -1;
      const isAmp = (type) => effect(type)?.category === 7 && levelOf(type) >= 0;
      const amp = used.find((block) => block.enabled && isAmp(block.type));
      const cabinet = used.find((block) => block.enabled && block.type === CABINET);
      const target = amp ? { slot: amp.slot, type: amp.type, index: levelOf(amp.type) }
        : cabinet ? { slot: cabinet.slot, type: CABINET, index: 0 } : null;
      if (!target) throw new Error('볼륨을 올릴 앰프나 캐비닛 블록이 없습니다.');
      const param = effect(target.type).params[target.index];
      const before = (await slot(target.slot)).values[target.index];
      const delayBlock = used.find((block) => !block.enabled && effect(block.type)?.category === DELAY_CATEGORY);
      // The NAM and guitar amp level laws are quadratic. Limit the rise to
      // 3 dB even on quiet patches and keep zero muted. Cabinet VOL is linear.
      const ratio = 10 ** (3 / (amp ? 40 : 20));
      const boosted = clamp(param, Math.min(before + amount * param.scale, Math.floor(before * ratio)));
      if (boosted <= before) throw new Error('솔로 부스트를 위해 앰프 레벨을 확인하세요.');
      await setParam(target.slot, target.index, boosted);
      if (delayBlock) {
        try { await setEnabled(delayBlock.slot, true); }
        catch (err) { await setParam(target.slot, target.index, before); throw err; }
      }
      return { slot: target.slot, index: target.index, before, delaySlot: delayBlock ? delayBlock.slot : null };
    }

    async function soloOff(memo) {
      await settled();
      await setParam(memo.slot, memo.index, memo.before);
      if (memo.delaySlot !== null) await setEnabled(memo.delaySlot, false);
    }

    // Fixed three-band NAM voicings in 0.1 dB. Use cuts so a voicing
    // doesn't act as a second boost on a calibrated capture.
    async function namEq(index, target, expected, model) {
      const before = await slot(index);
      if (before.type !== 33 || before.values.length < 6 ||
          (model !== undefined && before.values[0] !== model) ||
          (expected && expected.some((v, i) => before.values[i + 3] !== v))) {
        throw new Error('페달에서 읽은 값이 바뀌었습니다. 톤 편집을 다시 여세요.');
      }
      const from = before.values.slice(3, 6);
      const changed = [0, 1, 2].filter(i => from[i] !== target[i]);
      changed.sort((i, j) => (target[i] - from[i]) - (target[j] - from[j]));
      for (const i of changed) await setParam(index, i + 3, target[i]);
      return { kind: 'eq', slot: index, model: before.values[0], from, to: [...target] };
    }

    return { chain, settled, slot, namEq, setParam, setEnabled, setType, setOrder, cab, setCab, save, applyTone, soloOn, soloOff };
  }

  // Undo/redo of live edits. Entries: {kind: 'param'|'enabled'|'order'|'cab'|'type', slot, index?, from, to}.
  // One slider drag (same knob, less than 1.5 s apart) counts as a single step.
  function history({ limit = 100, now = Date.now } = {}) {
    let done = [];
    let undone = [];

    async function apply(live, entry, value) {
      if (entry.kind === 'param') await live.setParam(entry.slot, entry.index, value);
      else if (entry.kind === 'enabled') await live.setEnabled(entry.slot, value);
      else if (entry.kind === 'order') await live.setOrder(value);
      else if (entry.kind === 'eq') await live.namEq(entry.slot, value, value === entry.from ? entry.to : entry.from, entry.model);
      else if (entry.kind === 'cab') await live.setCab(entry.slot, value);
      else {
        await live.setType(entry.slot, value.type);
        if (value.type === EMPTY) return;
        for (let i = 0; i < value.values.length; i += 1) await live.setParam(entry.slot, i, value.values[i]);
        if (value.cab) await live.setCab(entry.slot, value.cab);
        await live.setEnabled(entry.slot, value.enabled);
      }
    }

    async function step(live, from, to, side) {
      const entry = from[from.length - 1];
      if (!entry) return null;
      await apply(live, entry, entry[side]);
      from.pop();
      to.push(entry);
      return entry;
    }

    return {
      push(entry) {
        const at = now();
        const last = done[done.length - 1];
        undone = [];
        if (last && entry.kind === 'param' && last.kind === 'param' && last.slot === entry.slot && last.index === entry.index && at - last.at < 1500) {
          last.to = entry.to;
          last.at = at;
          return;
        }
        done = [...done, { ...entry, at }].slice(-limit);
      },
      undo: (live) => step(live, done, undone, 'from'),
      redo: (live) => step(live, undone, done, 'to'),
      clear() { done = []; undone = []; },
      size: () => ({ undo: done.length, redo: undone.length }),
    };
  }

  // The footswitch "CTL" gesture (channel 16): define it as "toggle this preset's CTL
  // effects", then press and release footswitch 0 (firmware/controller/midi_control.h).
  function ctlMessages() {
    const definition = [5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].map((value, i) => [0xbf, 16 + i, value]);
    return [...definition, [0xbf, 28, 0], [0xbf, 29, 0]];
  }

  // Where each model/cabinet inside a preset file goes: an identical stored copy is reused,
  // otherwise it takes the first free number between `first` and `last`.
  function placeAssets(list, stored, first, last) {
    const taken = new Set(Object.keys(stored).map(Number));
    const plan = {};
    for (const asset of list) {
      const bytes = asset.record;
      const crc = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(bytes.length - 4, true);
      let to = Number(Object.keys(stored).find((n) => stored[n].crc === crc && Number(n) >= first) ?? NaN);
      const write = Number.isNaN(to);
      if (write) {
        to = first;
        while (to <= last && taken.has(to)) to += 1;
        if (to > last) throw new Error('앰프 모델이나 IR을 넣을 빈 자리가 없습니다.');
        taken.add(to);
      }
      plan[asset.number] = { to, write };
    }
    return plan;
  }

  // The app's song list in the pedal's own setlist format (names: 16 printable ASCII characters).
  function pedalSetlist(list) {
    const ascii = (text) => String(text || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 16).trim();
    const songs = list.slice(0, 64).map((entry, id) => ({
      id,
      name: ascii(entry.song.split(' — ').pop()) || `Song ${id + 1}`,
      parts: entry.parts.slice(0, 16).map((part, i) => ({
        name: ascii(part.label) || ascii(part.presetName) || `Part ${i + 1}`,
        preset: part.slot - 1,
      })),
    }));
    return { format: 'frost-setlist', version: 1, name: 'GP5 Deck', songs, order: songs.map((song) => song.id) };
  }

  // The three drives of effects/drives3 exist from firmware 1.0.0-beta.4 on.
  const ADDED_IN_BETA_4 = [68, 69, 70];

  function firmwareVersion(data) {
    if (!data || data[0] !== 0x7e || data[1] !== 0x1e || data[2] !== 1) return '';
    const text = String.fromCharCode(...data.slice(3)).split('\0')[0];
    return text.startsWith('FROST_FW:') ? text.slice(9) : '';
  }

  function supports(type, version) {
    if (!ADDED_IN_BETA_4.includes(type)) return true;
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?/.exec(version);
    if (!m) return false;
    const base = Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]);
    return base > 10000 || (base === 10000 && (m[4] === undefined || Number(m[4]) >= 4));
  }

  return { firmwareVersion, supports, EMPTY, CABINET, PRESETS, parseChain, parseSlot, formatValue, clamp, trimNamBand, blocks, movedOrder, editor, history, ctlMessages, placeAssets, pedalSetlist };
})();

if (typeof module !== 'undefined') module.exports = FrostTone;
