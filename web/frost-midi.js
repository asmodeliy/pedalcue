'use strict';

// The open firmware uses the OpenGP5 nibble envelope. Each BLE write must fit the pedal's 20-byte decoder.
const FrostMidi = (() => {
  const presetCount = 60;

  function blePackets(frame) {
    const packets = [];
    let packet = [0x80, 0x80, 0xf0];
    for (const byte of frame.slice(1, -1)) {
      if (packet.length === 20) {
        packets.push(packet);
        packet = [0x80];
      }
      packet.push(byte);
    }
    if (packet.length > 18) {
      packets.push(packet);
      packet = [0x80];
    }
    packet.push(0x80, 0xf7);
    packets.push(packet);
    return packets;
  }

  function label(value, maxLength) {
    return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^ -~]/g, ' ').replace(/ +/g, ' ').trim().slice(0, maxLength)
      .split('').map((char) => char.charCodeAt(0));
  }

  function recall(patch, labels) {
    const song = label(labels?.song, 20);
    const part = label(labels?.part, 12);
    return [0x7e, 0x25, patch, song.length, part.length, ...song, ...part];
  }

  function payload(frame, checksum) {
    if (frame.length < 10 || frame[0] !== 0xf0 || frame[frame.length - 1] !== 0xf7 || frame.length % 2) return null;
    const decoded = [];
    for (let i = 1; i < frame.length - 1; i += 2) {
      if (frame[i] > 15 || frame[i + 1] > 15) return null;
      decoded.push((frame[i] << 4) | frame[i + 1]);
    }
    const [crc, cls, index, size, ...data] = decoded;
    if (cls !== 1 || index !== 0 || data.length !== size || checksum([0, ...decoded.slice(1)]) !== crc) return null;
    return data;
  }

  // 7E 1C 03 only omits fields when the firmware confirms that there
  // is no queued preset, pending work or error. Unpack before UI dispatch.
  function expandStatus(data) {
    if (data.length !== 11 || data[0] !== 126 || data[1] !== 28 || data[2] !== 1 ||
        !(data[5] & 128) || (data[3] >= presetCount && data[3] !== 255) ||
        (data[6] > 127 && data[6] !== 255) || data[7] < 14 || data[7] > 114 ||
        data[8] < 25 || data[8] > 50 || (data[9] > 100 && data[9] !== 255)) return null;
    return [126,28,1,data[3],255,0,0,data[4] >> 7,data[4] & 127,1,...data.slice(5)];
  }

  function reader(onFrame) {
    let frame = null;
    function pushByte(byte) {
      if (byte === 0xf0) frame = [byte];
      else if (frame && byte === 0xf7) {
        const completed = [...frame, byte];
        frame = null;
        onFrame(completed);
      } else if (frame && byte < 0x80 && frame.length < 209) frame.push(byte);
      else if (byte < 0xf8) frame = null;
    }
    return {
      reset() { frame = null; },
      push(bytes, ble) {
        if (!ble) {
          bytes.forEach(pushByte);
          return;
        }
        if (bytes.length < 2 || bytes[0] < 0x80) return;
        let afterTimestamp = false;
        for (const byte of bytes.slice(1)) {
          if (byte >= 0x80 && !afterTimestamp) {
            afterTimestamp = true;
            continue;
          }
          afterTimestamp = false;
          pushByte(byte);
        }
      },
    };
  }

  return { presetCount, blePackets, label, recall, payload, expandStatus, reader };
})();
