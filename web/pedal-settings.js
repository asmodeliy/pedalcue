'use strict';

// The pedal's own menus (GLOBAL SETTINGS and per-preset CTL), set from the phone.
// Global settings are one 64-byte record at the start of storage group glb-0
// (firmware/controller/global_settings.h); the pedal reads it when it starts.
const FrostSettings = (() => {
  const onOff = [[0, '끔'], [1, '켬']];
  const range = (min, max, step, unit) => ({ min, max, step, unit });
  // at = byte offset; plus1 = stored as value + 1 with 0 meaning "default".
  const FIELDS = [
    { key: 'footswitch', group: 'foot', label: '풋스위치 짧게 밟기', at: 21, def: 0, options: [[0, '선택한 블록 켜고 끄기'], [1, 'CTL로 지정한 블록들 전환']] },
    { key: 'setlistHold', group: 'foot', label: '셋리스트 화면에서 길게 밟기', at: 12, def: 1, plus1: true, options: [[0, '튜너'], [1, '이전 파트']] },
    { key: 'tapTempo', group: 'foot', label: '풋스위치 탭 템포', at: 19, def: 0, plus1: true, options: onOff, cc: 92, ccValue: (v) => v * 127 },
    { key: 'tapNote', group: 'foot', label: '탭 음표', at: 17, def: 0, plus1: true, options: [[0, '4분음표'], [1, '점8분음표'], [2, '8분음표']], cc: 93, ccValue: (v) => v },
    { key: 'tapTarget', group: 'foot', label: '탭이 바꾸는 대상', at: 20, def: 0, plus1: true, options: [[0, '선택한 이펙트'], [1, '체인의 모든 템포 이펙트']], cc: 94, ccValue: (v) => v * 127 },
    { key: 'tempoLight', group: 'foot', label: '박자에 맞춰 LED 깜빡임', at: 18, def: 1, plus1: true, options: onOff },
    { key: 'ledOn', group: 'foot', label: '이펙트 켜짐 LED 색', at: 24, def: 0, fresh: 10, plus1: true, options: ['민트', '초록', '파랑', '하늘', '보라', '분홍', '빨강', '주황', '노랑', '흰색', '이펙트 색'].map((n, i) => [i, n]) },
    { key: 'ledOff', group: 'foot', label: '이펙트 꺼짐 LED 색', at: 25, def: 0, fresh: 4, plus1: true, options: ['어두운 빨강', '끔', '어두운 파랑', '어두운 흰색', '어두운 이펙트 색'].map((n, i) => [i, n]) },
    { key: 'inGain', group: 'audio', label: '입력 게인', at: 4, def: 0, signed: true, ...range(-20, 20, 1, ' dB') },
    { key: 'outLevel', group: 'audio', label: '출력 레벨', at: 5, def: 100, ...range(0, 100, 1, '%') },
    { key: 'outMode', group: 'audio', label: '출력 방식', at: 6, def: 0, options: [[0, '모노'], [1, '스테레오']] },
    { key: 'cabOverride', group: 'audio', label: '모든 캐비닛 IR 끄기', at: 7, def: 0, options: onOff },
    { key: 'directMonitor', group: 'audio', label: 'USB 녹음 중 직접 모니터', at: 22, def: 1, plus1: true, options: onOff },
    { key: 'eqBass', group: 'audio', label: '전역 EQ 저음', at: 14, def: 0, signed: true, ...range(-12, 12, 1, ' dB') },
    { key: 'eqMid', group: 'audio', label: '전역 EQ 중음', at: 15, def: 0, signed: true, ...range(-12, 12, 1, ' dB') },
    { key: 'eqTreble', group: 'audio', label: '전역 EQ 고음', at: 16, def: 0, signed: true, ...range(-12, 12, 1, ' dB') },
    { key: 'home', group: 'screen', label: '홈 화면', at: 9, def: 0, options: [[0, '체인'], [1, '프리셋'], [2, '스톰프'], [3, '셋리스트']] },
    { key: 'chainSize', group: 'screen', label: '체인 화면 크기', at: 26, def: 1, plus1: true, options: [[0, '작게'], [1, '보통'], [2, '크게']] },
    { key: 'brightness', group: 'screen', label: '화면 밝기', at: 8, def: 100, ...range(0, 100, 10, '%') },
    { key: 'tunerRef', group: 'screen', label: '튜너 기준음', at: 11, def: 440, offset: 400, ...range(425, 450, 1, ' Hz') },
    { key: 'bluetooth', group: 'screen', label: '블루투스 MIDI', at: 23, def: 1, plus1: true, options: onOff },
  ];
  const BYTES = 64;
  const GROUP_BYTES = 4032;

  const valid = (f, v) => Number.isInteger(v) && (f.options
    ? f.options.some(([o]) => o === v)
    : v >= f.min && v <= f.max && (v - f.min) % f.step === 0);

  const le32 = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

  function decode(group, crc32) {
    const written = group && group.slice(0, BYTES).some(Boolean);
    if (written && (group[0] !== 0x46 || group[1] !== 0x47 || (crc32 && le32(group, 60) !== crc32(group.subarray(0, 60)) >>> 0))) {
      throw new Error('페달의 설정 기록이 손상되어 읽을 수 없습니다.');
    }
    const out = {};
    for (const f of FIELDS) {
      let v = f.fresh ?? f.def;
      if (written) {
        const raw = group[f.at];
        v = f.def;
        if (f.plus1) v = raw ? raw - 1 : f.def;
        else if (f.offset) v = raw ? f.offset + raw : f.def;
        else v = f.signed && raw > 127 ? raw - 256 : raw;
      }
      out[f.key] = valid(f, v) ? v : f.def;
    }
    return out;
  }

  function encode(group, values, crc32) {
    const out = new Uint8Array(Math.max(GROUP_BYTES, group?.length || 0));
    if (group) out.set(group);
    out[0] = 0x46; out[1] = 0x47; out[2] = 1;
    for (const f of FIELDS) {
      const v = values[f.key];
      if (!valid(f, v)) throw new Error(`설정 값이 범위를 벗어났습니다: ${f.label}`);
      out[f.at] = (f.plus1 ? v + 1 : f.offset ? v - f.offset : v) & 255;
    }
    // A record that was never written has no last preset.
    if (!group || !group.slice(0, BYTES).some(Boolean)) out[10] = 255;
    new DataView(out.buffer).setUint32(60, crc32(out.subarray(0, 60)) >>> 0, true);
    return out;
  }

  // CTL mask in a stored preset record (bit = slot).
  const ctlMask = (rec) => (rec[2] === 2 ? rec[30] | (rec[31] << 8) : rec[27]);

  function withCtl(rec, mask, crc32) {
    const out = Uint8Array.from(rec);
    if (out[2] === 2) { out[30] = mask & 255; out[31] = mask >> 8; } else out[27] = mask & 63;
    new DataView(out.buffer).setUint32(out.length - 4, crc32(out.subarray(0, out.length - 4)) >>> 0, true);
    return out;
  }

  return { FIELDS, decode, encode, ctlMask, withCtl };
})();

if (typeof document !== 'undefined') (() => {
  const modal = $('pedal-modal');
  const SECTIONS = [['foot', '풋스위치'], ['audio', '오디오'], ['screen', '화면·시스템']];
  let shown = null;   // settings as read from the pedal
  let ctl = null;     // { index, mask }
  let busy = false;

  const connected = () => state.protocol === 'frost' && state.instrument === 'guitar' && state.mode !== 'none';
  const status = (text) => { $('pedal-status').textContent = text; };
  const node = (tag, className, text) => {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  async function withStore(label, task) {
    if (busy) return;
    if (!connected()) { status('오픈 펌웨어를 실행 중인 GP-5를 연결하세요.'); return; }
    busy = true;
    modal.dataset.busy = 'true';
    window.GP5Native?.setNamInstallAwake?.(true);
    status(label);
    try {
      const files = new FrostStorageLib.PedalFiles(FrostUi.ask);
      const who = await files.who();
      if (!who || who.storage < 2) throw new Error('이 펌웨어는 저장소 접근을 지원하지 않습니다.');
      await task(new FrostStorageLib.Store(files, who.storage));
    } catch (err) {
      status(`실패: ${err.message}`);
    } finally {
      busy = false;
      modal.dataset.busy = 'false';
      window.GP5Native?.setNamInstallAwake?.(false);
    }
  }

  // The stored settings group; a group that exists but cannot be read is never overwritten.
  async function readGroup(store) {
    const files = await store.scan();
    const group = await store.readGroup('glb', 0, files);
    const layout = store.group('glb');
    if (!group && store.newest(files, layout.firm, `${layout.prefix}0`)) throw new Error('페달의 설정 기록이 손상되어 읽을 수 없습니다.');
    return group;
  }

  function control(field, value) {
    const row = node('label', 'pedal-row');
    row.append(node('span', '', field.label));
    let input;
    if (field.options) {
      input = node('select', 'field');
      for (const [v, name] of field.options) {
        const option = node('option', '', name);
        option.value = String(v);
        input.append(option);
      }
      input.value = String(value);
      row.append(input);
    } else {
      const out = node('output', '', `${value}${field.unit}`);
      input = node('input');
      input.type = 'range';
      Object.assign(input, { min: field.min, max: field.max, step: field.step, value });
      input.addEventListener('input', () => { out.textContent = `${input.value}${field.unit}`; });
      row.append(out, input);
    }
    input.dataset.key = field.key;
    return row;
  }

  function renderSettings() {
    for (const [group, title] of SECTIONS) {
      const host = $(`pedal-${group}`);
      host.replaceChildren(node('h3', '', title));
      for (const field of FrostSettings.FIELDS.filter((f) => f.group === group)) host.append(control(field, shown[field.key]));
    }
    $('pedal-save').disabled = false;
  }

  async function renderCtl(store) {
    const host = $('pedal-ctl-list');
    host.replaceChildren();
    ctl = null;
    $('pedal-ctl-save').disabled = true;
    const reply = await FrostUi.ask([0x7e, 0x1c]);
    const index = reply && reply[2] === 1 ? reply[3] : 255;
    const record = index < FrostStorageLib.PRESETS ? await store.presetGet(index) : null;
    if (!record) {
      $('pedal-ctl-name').textContent = '페달에서 저장된 프리셋을 먼저 불러오세요.';
      return;
    }
    const catalog = await loadAssetJson('effects.json');
    const count = record[2] === 2 ? record[3] : 6;
    const mask = FrostSettings.ctlMask(record);
    ctl = { index, mask };
    $('pedal-ctl-name').textContent = `${patchCode(index)} ${patchName(index)}`;
    for (let k = 0; k < count; k += 1) {
      const slot = record[21 + k];
      const type = record[32 + 36 * slot];
      if (slot >= count || type === 255) continue;
      const label = node('label', 'pedal-check');
      const box = node('input');
      box.type = 'checkbox';
      box.value = String(slot);
      box.checked = !!(mask & (1 << slot));
      label.append(box, node('span', '', catalog.effects[type]?.name || `#${type}`));
      host.append(label);
    }
    $('pedal-ctl-save').disabled = false;
  }

  const read = () => withStore('페달 설정을 읽는 중… (블루투스는 시간이 걸려요)', async (store) => {
    shown = FrostSettings.decode(await readGroup(store), FrostStorageLib.crc32);
    renderSettings();
    await renderCtl(store);
    status('페달에서 읽었습니다.');
  });

  function changes() {
    const out = {};
    for (const input of modal.querySelectorAll('[data-key]')) {
      const value = Number(input.value);
      if (value !== shown[input.dataset.key]) out[input.dataset.key] = value;
    }
    return out;
  }

  function save() {
    if (!shown) return;
    const changed = changes();
    const keys = Object.keys(changed);
    if (!keys.length) { status('바꾼 설정이 없습니다.'); return; }
    // LED colours have their own live command, which the pedal saves by itself.
    if (keys.every((k) => k === 'ledOn' || k === 'ledOff')) {
      if (!connected()) { status('오픈 펌웨어를 실행 중인 GP-5를 연결하세요.'); return; }
      for (const key of keys) {
        const bytes = [0xbf, key === 'ledOn' ? 40 : 41, changed[key]];
        sendRawPacket(bytesToHex(state.mode === 'ble' ? [0x80, 0x80, ...bytes] : bytes));
      }
      Object.assign(shown, changed);
      status('LED 색을 바로 적용했습니다.');
      return;
    }
    if (!window.confirm('설정을 페달에 저장할까요? 저장한 뒤에는 페달을 바로 껐다 켜야 적용됩니다.')) return;
    withStore('설정을 저장하는 중… 연결을 유지하세요.', async (store) => {
      const group = await readGroup(store);
      const values = { ...FrostSettings.decode(group, FrostStorageLib.crc32), ...changed };
      await store.writeGroup('glb', 0, FrostSettings.encode(group, values, FrostStorageLib.crc32));
      const saved = FrostSettings.decode(await readGroup(store), FrostStorageLib.crc32);
      if (keys.some((k) => saved[k] !== changed[k])) throw new Error('저장한 값이 확인되지 않습니다. 다시 시도하세요.');
      shown = saved;
      for (const field of FrostSettings.FIELDS) {
        if (field.cc && field.key in changed) sendMidiCC(field.cc, field.ccValue(changed[field.key]));
      }
      status('저장했습니다. 지금 페달 전원을 껐다 켜세요. 그 전에 프리셋을 바꾸면 이전 설정으로 돌아갑니다.');
    });
  }

  function saveCtl() {
    if (!ctl) return;
    const mask = [...$('pedal-ctl-list').querySelectorAll('input:checked')].reduce((m, box) => m | (1 << Number(box.value)), 0);
    const { index } = ctl;
    if (!window.confirm(`${patchCode(index)}의 CTL 지정을 저장하고 프리셋을 다시 불러올까요? 저장하지 않은 톤 수정은 사라집니다.`)) return;
    withStore('CTL 지정을 저장하는 중…', async (store) => {
      const record = await store.presetGet(index);
      if (!record) throw new Error('비어 있는 프리셋입니다.');
      await store.presetPut(index, FrostSettings.withCtl(record, mask, FrostStorageLib.crc32));
      const saved = await store.presetGet(index);
      if (!saved || FrostSettings.ctlMask(saved) !== mask) throw new Error('저장한 값이 확인되지 않습니다. 다시 시도하세요.');
      await FrostUi.ask([0x7e, 0x1d, index]);
      ctl.mask = mask;
      status('CTL 지정을 저장했습니다.');
    });
  }

  function open() {
    modal.showModal();
    if (connected()) read();
    else status('오픈 펌웨어를 실행 중인 GP-5를 연결하세요.');
  }

  for (const button of document.querySelectorAll('[data-open-pedal]')) button.addEventListener('click', open);
  $('btn-close-pedal').addEventListener('click', () => modal.close());
  $('pedal-read').addEventListener('click', read);
  $('pedal-save').addEventListener('click', save);
  $('pedal-ctl-save').addEventListener('click', saveCtl);
  $('pedal-controller').addEventListener('click', () => { modal.close(); $('btn-footswitch').click(); });
})();

if (typeof module !== 'undefined') module.exports = FrostSettings;
