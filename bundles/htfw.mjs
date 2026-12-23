// Edits a Valeton GP-5 firmware file (HTFW) chosen by the player: factory preset names,
// volume, tempo and the boot animation. Section sizes never change; only the checksums are
// recomputed.
const TABLE = 0x38;
const ENTRY = 16;
const HEADER = 0x88;
const STRIDE = 0x400;
const COUNT = 50;
const LOGO_SLOT = 58053; // the stock animation's size in V1.0.6

function crc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc & 0xffff;
}

const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const ascii = (b, from, length) => {
  const slice = b.subarray(from, from + length);
  const end = slice.indexOf(0);
  return String.fromCharCode(...(end < 0 ? slice : slice.subarray(0, end)));
};

export function gifInfo(bytes, off) {
  if (ascii(bytes, off, 3) !== 'GIF') return null;
  const table = (packed) => (packed & 0x80 ? 3 * (2 << (packed & 7)) : 0);
  const width = bytes[off + 6] | (bytes[off + 7] << 8);
  const height = bytes[off + 8] | (bytes[off + 9] << 8);
  let i = off + 13 + table(bytes[off + 10]);
  let frames = 0;
  const blocks = () => { while (i < bytes.length) { const size = bytes[i]; i += 1; if (!size) return; i += size; } };
  while (i < bytes.length) {
    const tag = bytes[i];
    i += 1;
    if (tag === 0x3b) return { length: i - off, width, height, frames };
    if (tag === 0x21) { i += 1; blocks(); }
    else if (tag === 0x2c) { frames += 1; i += 9 + table(bytes[i + 8]) + 1; blocks(); }
    else return null;
  }
  return null;
}

function sections(bytes) {
  const data = view(bytes);
  const count = data.getUint16(34, true);
  return Array.from({ length: Math.min(count, 5) }, (_, i) => {
    const entry = TABLE + i * ENTRY;
    return {
      entry,
      tag: String.fromCharCode(bytes[entry + 3]),
      crc: data.getUint16(entry, false),
      offset: HEADER + data.getUint32(entry + 8, true),
      size: data.getUint32(entry + 12, true),
    };
  });
}

function findLogo(bytes, section) {
  const area = bytes.subarray(section.offset, section.offset + section.size);
  for (let i = area.indexOf(0x47); i >= 0; i = area.indexOf(0x47, i + 1)) {
    if (area[i + 1] !== 0x49 || area[i + 2] !== 0x46 || area[i + 3] !== 0x38) continue;
    const info = gifInfo(area, i);
    if (!info || info.width !== 160 || info.height !== 34) return null;
    // The slot is the animation plus the zero padding left by an earlier, smaller one.
    let room = info.length;
    while (room < LOGO_SLOT && i + room < area.length && area[i + room] === 0) room += 1;
    return { offset: section.offset + i, relative: i, length: info.length, room };
  }
  return null;
}

export function parse(bytes) {
  if (bytes.length < HEADER || ascii(bytes, 0, 4) !== 'HTFW' || ascii(bytes, 12, 16) !== 'GP-5') {
    throw new Error('GP-5 펌웨어(.bin) 파일이 아닙니다.');
  }
  const data = view(bytes);
  const list = sections(bytes);
  const intact = data.getUint32(8, true) === bytes.length && data.getUint16(4, false) === crc16(bytes.subarray(6))
    && list.every((s) => s.offset + s.size <= bytes.length && crc16(bytes.subarray(s.offset, s.offset + s.size)) === s.crc);
  if (!intact) throw new Error('파일의 체크섬이 맞지 않습니다. 손상된 파일입니다.');
  const bank = list.find((s) => s.tag === 'e');
  const app = list.find((s) => s.tag === 'b');
  if (!bank || bank.size < COUNT * STRIDE) throw new Error('이 파일에는 프리셋 영역이 없습니다.');
  const presets = Array.from({ length: COUNT }, (_, i) => {
    const base = bank.offset + i * STRIDE;
    if (data.getUint16(base, true) !== 0x5aa5) return null;
    return { slot: i + 1, name: ascii(bytes, base + 0x0a, 11), volume: bytes[base + 0x15], bpm: bytes[base + 0x16] };
  }).filter(Boolean);
  const logo = app ? findLogo(bytes, app) : null;
  return { presets, logo, logoRoom: logo?.room ?? 0, bank };
}

function sealed(bytes) {
  const data = view(bytes);
  for (const s of sections(bytes)) data.setUint16(s.entry, crc16(bytes.subarray(s.offset, s.offset + s.size)), false);
  data.setUint16(4, crc16(bytes.subarray(6)), false);
  return bytes;
}

export function setPreset(source, slot, { name, volume, bpm, templateSlot } = {}) {
  const { bank, presets } = parse(source);
  const bytes = Uint8Array.from(source);
  const known = (n) => presets.some((p) => p.slot === n);
  if (!known(slot)) throw new Error('프리셋 번호는 P01–P50입니다.');
  const base = bank.offset + (slot - 1) * STRIDE;
  if (templateSlot) {
    if (!known(templateSlot)) throw new Error('복사할 프리셋 번호는 P01–P50입니다.');
    const from = bank.offset + (templateSlot - 1) * STRIDE;
    bytes.set(source.subarray(from, from + STRIDE), base);
  }
  if (name !== undefined) {
    const clean = String(name).replace(/[^\x20-\x7e]/g, '').slice(0, 10);
    bytes.fill(0, base + 0x0a, base + 0x15);
    bytes.set(Array.from(clean, (c) => c.charCodeAt(0)), base + 0x0a);
  }
  if (volume !== undefined) bytes[base + 0x15] = Math.max(0, Math.min(100, Math.round(volume)));
  if (bpm !== undefined) bytes[base + 0x16] = Math.max(40, Math.min(240, Math.round(bpm)));
  return sealed(bytes);
}

export function setBootGif(source, gif) {
  const { logo } = parse(source);
  if (!logo) throw new Error('이 파일에서 부팅 로고를 찾지 못했습니다.');
  const info = gifInfo(gif, 0);
  if (!info || info.width !== 160 || info.height !== 34) throw new Error('부팅 로고는 160×34 GIF여야 합니다.');
  if (gif.length > logo.room) throw new Error(`로고가 너무 큽니다 (${gif.length} / ${logo.room} 바이트).`);
  const bytes = Uint8Array.from(source);
  bytes.fill(0, logo.offset, logo.offset + logo.room);
  bytes.set(gif, logo.offset);
  // The display descriptor in front of the image also records its length.
  const data = view(bytes);
  if (logo.relative >= 8 && data.getUint32(logo.offset - 4, true) === 0x10000 + logo.relative) {
    data.setUint32(logo.offset - 8, gif.length, true);
  }
  return sealed(bytes);
}

// A small GIF89a writer: indexed frames, plays once. Codes are emitted without building a
// dictionary (a clear code keeps the width fixed), which any decoder accepts.
export function encodeGif(frames, palette, delays, width = 160, height = 34) {
  let bits = 1;
  while ((1 << bits) < palette.length) bits += 1;
  const codeSize = Math.max(2, bits);
  const word = (v) => [v & 255, v >> 8];
  const out = [...Array.from('GIF89a', (c) => c.charCodeAt(0)), ...word(width), ...word(height), 0x80 | (bits - 1), 0, 0];
  for (let i = 0; i < (1 << bits); i += 1) out.push(...(palette[i] || [0, 0, 0]));
  out.push(0x21, 0xff, 11, ...Array.from('NETSCAPE2.0', (c) => c.charCodeAt(0)), 3, 1, 1, 0, 0);
  frames.forEach((pixels, index) => {
    out.push(0x21, 0xf9, 4, 0, ...word(delays[index] ?? 20), 0, 0);
    out.push(0x2c, 0, 0, 0, 0, ...word(width), ...word(height), 0, codeSize);
    const clear = 1 << codeSize;
    const widthBits = codeSize + 1;
    const packed = [];
    let buffer = 0;
    let used = 0;
    const emit = (code) => {
      buffer |= code << used;
      used += widthBits;
      while (used >= 8) { packed.push(buffer & 255); buffer >>= 8; used -= 8; }
    };
    pixels.forEach((pixel, i) => {
      if (i % (clear - 2) === 0) emit(clear);
      emit(pixel);
    });
    emit(clear + 1);
    if (used) packed.push(buffer & 255);
    for (let i = 0; i < packed.length; i += 255) {
      const chunk = packed.slice(i, i + 255);
      out.push(chunk.length, ...chunk);
    }
    out.push(0);
  });
  out.push(0x3b);
  return Uint8Array.from(out);
}
