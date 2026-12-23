export { catalogInput, parseCapture } from "./nam-input.mjs";
import { PedalFiles, checkRecord, crc32 } from '../vendor/frost/web/pedal.js';
import { Store, PRESETS, NAM_TYPE, IR_TYPE, checkPreset, presetAssets, presetName, recordCrc, renamePreset } from '../vendor/frost/web/store.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const equal = (a, b) => a?.length === b.length && a.every((byte, i) => byte === b[i]);

const bounded = (value, min, max, fallback = 0) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

export function capturePreset(template, name, model, fullCapture, level, settings = {}) {
  if (!Number.isFinite(level) || level <= 0 || level > 100) throw new Error('변환된 모델의 출력 레벨이 유효하지 않습니다.');
  const record = renamePreset(template, name);
  const count = record[3];
  const offset = block => 32 + 36 * block;
  if (count !== 9) throw new Error('오픈 펌웨어 프리셋 형식을 확인할 수 없습니다.');
  const before = new DataView(template.buffer, template.byteOffset, template.byteLength);
  const data = new DataView(record.buffer);
  let next = 0;
  function add(type, parameters) {
    const at = offset(next++);
    record.set([type, 1, 0, parameters.length], at);
    parameters.forEach((value, i) => data.setFloat32(at + 4 * (i + 1), value, true));
  }
  // Set up the captured amp directly. Stock gates, drives and preset trims are model-specific.
  record.fill(0, 20, record.length - 4);
  for (let i = 0; i < count; i++) {
    record[21 + i] = i;
    record[offset(i)] = 255;
  }
  const refs = offset(count);
  data.setUint16(refs, 0xffff, true);
  data.setUint16(refs + 2, 0xffff, true);
  const eq = settings.eq || {};
  add(NAM_TYPE, [model, 0, level, bounded(eq.bass, -3, 3), bounded(eq.mid, -3, 3),
    bounded(bounded(eq.treble, -3, 3) + 0.5 * bounded(eq.presence, -3, 3), -3, 3), 0]);
  if (!fullCapture) {
    let cabinet = null;
    let cabinetIndex = 0;
    for (let i = 0; i < count; i++) {
      const at = offset(i);
      if (template[at] !== IR_TYPE) continue;
      if (template[at + 1] && cabinetIndex < 2) {
        cabinet = [at, before.getUint16(refs + 2 * cabinetIndex, true)];
        break;
      }
      cabinetIndex++;
    }
    if (!cabinet) throw new Error('기본 프리셋에 활성 캐비닛이 없습니다. 앰프 + 캐비닛 캡처를 선택하세요.');
    const [at, ir] = cabinet;
    add(IR_TYPE, [1, bounded(before.getFloat32(at + 8, true), 0, 400),
      bounded(before.getFloat32(at + 12, true), 1000, 20000, 20000)]);
    data.setUint16(refs, ir, true);
  }
  const delay = bounded(settings.delayMix, 0, 18);
  const reverb = bounded(settings.reverbMix, 0, 24);
  if (delay) add(17, [delay, 20, bounded(settings.delayMs, 60, 800, 310), 0, 0, 0]);
  if (reverb) add(19, [reverb, 54, 30, 0, 0]);
  const end = record.length - 4;
  data.setUint32(end, crc32(record.subarray(0, end)), true);
  return record;
}

// Convert only the chain built by capturePreset to the live editor's raw units.
export function previewTone(record, catalog) {
  checkPreset(record);
  const data = new DataView(record.buffer, record.byteOffset, record.byteLength);
  const chain = [];
  for (let i = 0; i < record[3]; i++) {
    const at = 32 + i * 36;
    const type = record[at];
    if (type === 255) break;
    const info = catalog.effects[type];
    if (!info || info.params.length !== record[at + 3]) throw new Error('Invalid capture chain');
    const params = Object.fromEntries(info.params.map((param, p) => [
      param.name, Math.round(data.getFloat32(at + 4 * (p + 1), true) * param.scale),
    ]));
    const block = { type, params };
    if (type === IR_TYPE) {
      // The legacy cab stores linear gain. frost_control_from_dsp maps unity to VOL 50.
      params.VOL = Math.round(data.getFloat32(at + 4, true) * 50);
      const ref = data.getUint16(32 + record[3] * 36, true);
      block.cab = ref === 0xffff ? 0 : ref + 1;
    }
    chain.push(block);
  }
  return { name: presetName(record), chain };
}

function slotReader(store, files) {
  const groups = new Map();
  return async (kind, index) => {
    const group = store.group(kind);
    const number = Math.floor(index / group.slots);
    const name = group.prefix + number;
    if (!groups.has(name)) {
      const header = store.newest(files, group.firm, name);
      const data = await store.readGroup(kind, number, files);
      if (header && !data) throw new Error('GP-5 저장 데이터의 체크섬이 맞지 않습니다.');
      groups.set(name, { data: data ?? new Uint8Array(group.slots * group.size), expected: header?.seq ?? null });
    }
    const snapshot = groups.get(name);
    const start = index % group.slots * group.size;
    return { ...snapshot, record: snapshot.data.subarray(start, start + group.size), kind, number, start };
  };
}

const blank = bytes => bytes.every(byte => byte === 0) || bytes.every(byte => byte === 255);

async function writeSlot(store, slot, record) {
  const data = Uint8Array.from(slot.data);
  data.set(record, slot.start);
  await store.writeGroup(slot.kind, slot.number, data, undefined, slot.expected);
}

export async function installCapture(ask, { preset, name, record, level, fullCapture, settings, reserved, replace, modelOnly = false }, progress) {
  checkRecord(record);
  const transport = new PedalFiles(ask);
  const identity = await transport.who();
  if (identity?.firmware !== 'frost' || identity.storage !== 3) {
    throw new Error('오픈 펌웨어의 프리셋 저장소를 확인할 수 없습니다.');
  }
  const store = new Store(transport, identity.storage);
  progress(modelOnly ? 'GP-5에서 앰프 모델 위치를 확인하는 중…' : 'GP-5에서 빈 프리셋과 모델 위치를 확인하는 중…');
  const files = await store.scan();
  const read = slotReader(store, files);
  const source = await read('pst', preset);
  checkPreset(source.record);

  const legacy = new Set(files.filter(header => header.firm === store.group('amp').firm && /^amp-\d{2}$/.test(header.name))
    .map(header => Number(header.name.slice(4))));
  let freeModel;
  let existingModel;
  for (let index = 1; index <= 63; index++) {
    if (legacy.has(index)) continue;
    const slot = await read('amp', index);
    if (equal(slot.record, record)) {
      existingModel = { ...slot, index };
      break;
    }
    if (!freeModel && blank(slot.record)) freeModel = { ...slot, index };
  }
  const model = existingModel || freeModel;
  if (!model) throw new Error('GP-5에 비어 있는 앰프 모델 위치가 없습니다.');
  const custom = capturePreset(source.record, name, model.index, fullCapture, level, settings);
  // A full preset bank still has independent model storage. Only write the
  // model group and return the desired live chain without touching any preset.
  if (modelOnly) {
    if (!existingModel) {
      progress('변환된 앰프 모델을 GP-5에 저장하는 중…');
      await writeSlot(store, model, record);
    }
    if (!equal(await store.slot('amp', model.index), record)) {
      throw new Error('저장한 모델과 프리셋을 GP-5에서 다시 확인할 수 없습니다.');
    }
    return { model: model.index, checksum: recordCrc(record), preview: custom };
  }
  let emptyPreset;
  let existingPreset;
  let replacement;
  for (let index = 54; index < PRESETS; index++) {
    if (reserved.has(index)) continue;
    const slot = await read('pst', index);
    if (equal(slot.record, custom)) {
      existingPreset = { ...slot, index };
      break;
    }
    if (!emptyPreset && blank(slot.record)) emptyPreset = { ...slot, index };
    if (replace?.patch === index && !blank(slot.record)) {
      const [active] = presetAssets(slot.record).models;
      const oldModel = active === replace.model && await read('amp', active);
      if (oldModel && recordCrc(oldModel.record) === replace.checksum && presetName(slot.record) === name &&
          (replace.presetChecksum == null || recordCrc(slot.record) === replace.presetChecksum)) {
        replacement = { ...slot, index };
      }
    }
  }
  const destination = existingPreset || replacement || emptyPreset;
  if (!destination) throw new Error('P55–P60이 가득 찼거나 예약됐습니다. 모델 저장 후 연주를 누르면 프리셋을 유지합니다.');
  const originalPreset = replacement === destination ? Uint8Array.from(replacement.record) : null;

  if (!existingModel) {
    progress('변환된 앰프 모델을 GP-5에 저장하는 중…');
    await writeSlot(store, model, record);
  }
  if (!existingPreset) {
    progress('곡 프리셋을 저장하고 다시 읽는 중…');
    await writeSlot(store, destination, custom);
  }
  if (!equal(await store.slot('amp', model.index), record) ||
      !equal(await store.presetGet(destination.index), custom)) {
    throw new Error('저장한 모델과 프리셋을 GP-5에서 다시 확인할 수 없습니다.');
  }
  async function rollback() {
    if (!existingPreset && equal(await store.presetGet(destination.index), custom)) {
      await store.presetPut(destination.index, originalPreset);
    }
  }
  return { patch: destination.index, model: model.index, checksum: recordCrc(record),
    presetChecksum: recordCrc(custom), rollback };
}

async function dspStatus(ask, request, command, size) {
  const staged = await ask([0x7e, 3, 0, 0, ...request]);
  if (staged?.[2] !== 1) return null;
  const answer = await ask([0x7e, 4, request.length, 0, 50]);
  if (answer?.length !== size + 4 || answer[2] !== 1 || answer[3] !== size ||
      answer[4] !== command || answer[5] !== 0x7f) return null;
  const reply = new DataView(answer.buffer, answer.byteOffset + 4, size);
  return !reply.getUint32(12, true) && reply.getUint32(8, true) === 0x01055052 ? reply : null;
}

export async function verifyCapture(ask, installed, recall) {
  if (!installed.preview) {
    const accepted = await ask(recall);
    if (accepted?.length !== 4 || accepted[2] !== 1 || accepted[3] !== installed.patch) {
      throw new Error('GP-5가 새 프리셋 전환을 받아들이지 않았습니다.');
    }
  }
  const request = [0x48, 0x7f, 32, 0, 1, 0, 0, 0, 0x52, 0x50, 5, 1, ...new Uint8Array(20)];
  const end = Date.now() + 18000;
  while (Date.now() < end) {
    const status = await ask([0x7e, 0x1c]);
    if (status?.length === 10 && status[4] === 255 && !status[5]) {
      if (status[6]) throw new Error('GP-5에서 프리셋을 열지 못했습니다.');
      if ((installed.preview || status[3] === installed.patch) && status[9]) {
        const reply = await dspStatus(ask, request, 0x48, 48);
        if (reply?.getUint32(16, true) === installed.model && reply.getUint32(20, true) === installed.checksum) {
          const line = await dspStatus(ask, [0x3b, 0x7f, 12, 0, 1, 0, 0, 0, 0x52, 0x50, 5, 1], 0x3b, 48);
          if (line && (line.getUint32(28, true) || line.getUint32(32, true))) {
            throw new Error('GP-5의 DSP 출력 보호가 작동했습니다. 본체를 다시 켠 뒤 적용을 재시도하세요.');
          }
          return { lowVolume: line?.getUint32(16, true) === 1 && line.getUint32(24, true) < 655 };
        }
      }
    }
    await pause(280);
  }
  throw new Error('GP-5 DSP가 새 모델을 불러왔는지 확인할 수 없습니다.');
}
