// Stand-in for the open firmware's live-edit commands, following firmware/controller/live_host.h.
export function fakePedal(catalog, { slots = 9, dspHeavy = [] } = {}) {
  const types = Array(slots).fill(255);
  const cabinets = Array(slots).fill(0);
  const enabled = Array(slots).fill(0);
  const values = Array.from({ length: slots }, () => Array(8).fill(0));
  let order = [...Array(slots).keys()];
  const log = [];
  const saved = new Map();
  let busy = 0;
  let saving = 0;

  function setType(slot, type) {
    types[slot] = type;
    enabled[slot] = 0;
    const params = type === 255 ? [] : catalog.effects[type].params;
    values[slot] = Array.from({ length: 8 }, (_, i) => params[i]?.initial ?? 0);
  }

  // Controller flash for the storage commands (fcm_files.h): 33 sectors, erased = 0xff.
  const base = 0x13f000;
  const flash = new Uint8Array(33 * 0x1000).fill(255);
  const address = (p) => (p[2] | (p[3] << 8) | (p[4] << 16) | (p[5] << 24)) - base;

  function reply(payload) {
    const [, command, a, b] = payload;
    log.push([...payload]);
    const ok = (flag = 1) => Uint8Array.from([0x7e, command, flag]);
    if (command === 0x0d) return Uint8Array.from([0x7e, 0x0d, 1, 0, 2, 1, ...[...'frost'].map((c) => c.charCodeAt(0)), 0, 3]);
    if (command === 0x05) return Uint8Array.from([0x7e, 0x05, 1, ...flash.subarray(address(payload), address(payload) + payload[6])]);
    if (command === 0x07) { flash.fill(255, address(payload), address(payload) + 0x1000); return ok(); }
    if (command === 0x08) { payload.slice(6).forEach((byte, i) => { flash[address(payload) + i] &= byte; }); return ok(); }
    if (command === 0x0e) return ok();
    if (command === 0x1b) return Uint8Array.from([0x7e, 0x1b, 1, 1, 0, 0, 0, 0]);
    if (command === 0x18) {
      const editable = busy > 0 ? (busy -= 1, 0) : 1;
      return Uint8Array.from([0x7e, 0x18, 1, ...types, ...order, ...enabled, 0, 0, 0, 0, editable, 0, 0]);
    }
    if (command === 0x14) {
      const params = types[a] === 255 ? 0 : Math.min(8, catalog.effects[types[a]].params.length);
      const data = [0x7e, 0x14, 1, a, types[a], enabled[a], order.indexOf(a), params];
      for (const v of values[a]) data.push(v & 255, (v >> 8) & 255);
      return Uint8Array.from(data);
    }
    if (command === 0x15) {
      const param = catalog.effects[types[a]]?.params[b];
      if (!param) return ok(0);
      const raw = (payload[4] | (payload[5] << 8)) << 16 >> 16;
      values[a][b] = Math.min(param.max, Math.max(param.min, raw));
      return ok();
    }
    if (command === 0x16) { enabled[a] = b ? 1 : 0; return ok(); }
    if (command === 0x17) {
      busy = 2;
      if (!dspHeavy.includes(b)) setType(a, b);
      return ok();
    }
    if (command === 0x1f) { order = payload.slice(2); busy = 1; return ok(); }
    if (command === 0x19) {
      if (types[a] !== 3) return ok(0);
      const data = new Uint8Array(25);
      data.set([0x7e, 0x19, 1, a, cabinets[a]]);
      data.set([...'BUILT IN'].map((c) => c.charCodeAt(0)), 8);
      return data;
    }
    if (command === 0x1a && types[a] === 3) { cabinets[a] = b; return ok(); }
    if (command === 0x20) {
      if (payload.length === 2) {
        const pending = saving > 0 ? (saving -= 1, 1) : 0;
        return Uint8Array.from([0x7e, 0x20, 1, pending, 0, 0, 0, 0]);
      }
      saving = 2;
      saved.set(a, { name: String.fromCharCode(...payload.slice(3)), types: [...types] });
      return ok();
    }
    return null;
  }

  return { reply, ask: async (payload) => reply(payload), types, enabled, values, log, saved, setType, get order() { return order; } };
}
