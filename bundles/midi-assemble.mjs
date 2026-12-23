// Android delivers raw MIDI bytes in arbitrary pieces; Web MIDI code expects one whole message at a time.
export function midiAssembler(emit) {
  let message = [];
  let need = 0;
  const length = (status) => {
    if (status >= 0xf8) return 1;
    if (status === 0xf2) return 3;
    if (status === 0xf1 || status === 0xf3) return 2;
    if (status >= 0xf4) return 1;
    return (status & 0xf0) === 0xc0 || (status & 0xf0) === 0xd0 ? 2 : 3;
  };
  return (bytes) => {
    for (const byte of bytes) {
      if (byte >= 0xf8) { emit(Uint8Array.of(byte)); continue; }
      if (byte === 0xf7) {
        if (message[0] === 0xf0) emit(Uint8Array.from([...message, byte]));
        message = [];
        continue;
      }
      if (byte & 0x80) {
        message = [byte];
        need = byte === 0xf0 ? Infinity : length(byte);
      } else if (message.length) message.push(byte);
      else continue;
      if (message.length === need) {
        emit(Uint8Array.from(message));
        // Running status: further data bytes belong to the same channel message type.
        message = message[0] < 0xf0 ? [message[0]] : [];
      }
    }
  };
}
