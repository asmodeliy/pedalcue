'use strict';

// Live gain control for Frost presets. Uses the pedal's live-edit commands:
//   7E 18        chain  -> 7E 18 ok types[N] order[N] enabled[N] rev(4) editable refusals why
//   7E 14 slot   slot   -> 7E 14 ok slot type enabled position count values[8] (int16 LE)
//   7E 15 s p v  set    -> 7E 15 ok   (value in control integers, clamped by the pedal)
//   7E 20 i name save the live sound to preset i -> 7E 20 ok
// Control integers are value * scale (NAM capture GAIN: -120..120 = -12.0..+12.0 dB).
const FrostGain = (() => {
  // type id -> [name, gain control index, level control index, min, max, scale, kind]
  const AMP = 'amp';
  const DRIVE = 'drive';
  const STAGES = {
    4: ['OVERDRIVE', 0, 2, 0, 100, 1, DRIVE],
    9: ['SCREAMING MID OD', 0, 2, 0, 100, 1, DRIVE],
    10: ['BLUESY CRUNCH OD', 0, 2, 0, 100, 1, DRIVE],
    11: ['GOLDEN HORSE OD', 0, 2, 0, 100, 1, DRIVE],
    12: ['BRITISH BREAKUP OD', 0, 2, 0, 100, 1, DRIVE],
    13: ['OBSESSIVE DRIVE', 0, 2, 0, 100, 1, DRIVE],
    14: ['ORANGE BOX DIST', 0, 2, 0, 100, 1, DRIVE],
    15: ['MOUSE DISTORTION', 0, 2, 0, 100, 1, DRIVE],
    16: ['PLUS DISTORTION', 0, 1, 0, 100, 1, DRIVE],
    33: ['NAM FCM CAPTURE', 1, 2, -120, 120, 10, AMP],
    40: ['TREBLE RANGER BOOST', 0, 2, 0, 100, 1, DRIVE],
    43: ['ROUND FACE FUZZ', 0, 1, 0, 100, 1, DRIVE],
    45: ['US DELUXE CLEAN', 0, 6, 0, 100, 1, AMP],
    46: ['US DOUBLE CLEAN', 0, 6, 0, 100, 1, AMP],
    47: ['BRIT CHIME 30', 0, 6, 0, 100, 1, AMP],
    48: ['JAZZ CLEAN 120', 0, 6, 0, 100, 1, AMP],
    49: ['BRIT 800 CRUNCH', 0, 6, 0, 100, 1, AMP],
    50: ['CALI HIGH GAIN', 0, 6, 0, 100, 1, AMP],
    51: ['BROWN SOUND HIGH GAIN', 0, 6, 0, 100, 1, AMP],
    56: ['BIG PI FUZZ', 0, 2, 0, 100, 1, DRIVE],
    57: ['CLEAN BOOST', 0, -1, 0, 200, 10, DRIVE],
    61: ['SUPER LEAD 100', 1, 7, 0, 100, 1, AMP],
    62: ['SUPER YELLOW OD', 0, 2, 0, 100, 1, DRIVE],
    63: ['MEGA METAL DIST', 0, 5, 0, 100, 1, DRIVE],
    64: ['SWEDISH SAW DIST', 0, 3, 0, 100, 1, DRIVE],
    65: ['BLAST FUZZ', 0, 3, 0, 100, 1, DRIVE],
  };
  const EMPTY = 255;

  function describe(type) {
    const row = STAGES[type];
    if (!row) return null;
    const [name, gain, level, min, max, scale, kind] = row;
    return { type, name, gain, level, min, max, scale, kind };
  }

  function parseChain(data) {
    if (!data || data[0] !== 0x7e || data[1] !== 0x18 || data[2] !== 1) return null;
    const count = (data.length - 10) / 3;
    if (!Number.isInteger(count) || count < 1) return null;
    const types = Array.from(data.slice(3, 3 + count));
    const order = Array.from(data.slice(3 + count, 3 + 2 * count));
    const enabled = Array.from(data.slice(3 + 2 * count, 3 + 3 * count)).map(Boolean);
    return { count, types, order, enabled };
  }

  // Amps first, then drive pedals; within a kind, in signal order.
  function stages(chain) {
    if (!chain) return [];
    const found = [];
    chain.types.forEach((type, slot) => {
      const info = type === EMPTY ? null : describe(type);
      if (!info) return;
      const position = chain.order.indexOf(slot);
      found.push({ ...info, slot, enabled: chain.enabled[slot], position: position < 0 ? slot : position });
    });
    const rank = (stage) => (stage.kind === AMP ? 0 : 1);
    return found.sort((a, b) => rank(a) - rank(b) || a.position - b.position);
  }

  function readSlot(slot) { return [0x7e, 0x14, slot]; }

  function parseSlot(data) {
    if (!data || data[0] !== 0x7e || data[1] !== 0x14 || data[2] !== 1 || data.length < 24) return null;
    const count = Math.min(data[7], 8);
    const values = [];
    for (let i = 0; i < count; i += 1) {
      const raw = data[8 + 2 * i] | (data[9 + 2 * i] << 8);
      values.push(raw > 0x7fff ? raw - 0x10000 : raw);
    }
    return { slot: data[3], type: data[4], enabled: !!data[5], position: data[6], values };
  }

  // Legacy records lack a slot and NAM model. Keep them in storage but
  // don't automatically write a value whose destination cannot be verified.
  function matchesOverride(saved, stage) {
    return !!saved && saved.type === stage.type && saved.slot === stage.slot && saved.index === stage.gain
      && (stage.type !== 33 || (Number.isInteger(stage.model) && saved.model === stage.model))
      && Number.isInteger(saved.raw) && saved.raw >= stage.min && saved.raw <= stage.max;
  }

  function clamp(stage, raw) {
    return Math.min(stage.max, Math.max(stage.min, Math.round(raw)));
  }

  function setParam(slot, index, raw) {
    const value = raw < 0 ? raw + 0x10000 : raw;
    return [0x7e, 0x15, slot, index, value & 0xff, (value >> 8) & 0xff];
  }

  function save(preset, label) {
    return [0x7e, 0x20, preset, ...label];
  }

  function acknowledged(data, command) {
    return !!data && data[0] === 0x7e && data[1] === command && data[2] === 1;
  }

  function format(stage, raw) {
    const value = raw / stage.scale;
    const text = stage.scale === 1 ? String(value) : value.toFixed(1);
    return stage.scale === 10 && stage.kind === AMP && stage.type === 33
      ? `${value > 0 ? '+' : ''}${text} dB` : text;
  }

  return { stages, describe, matchesOverride, parseChain, readSlot, parseSlot, setParam, save, clamp, acknowledged, format };
})();

if (typeof module !== 'undefined') module.exports = FrostGain;
