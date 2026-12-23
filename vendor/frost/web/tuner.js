// Tuner on the page: the pitch of the guitar that the GP-5 sends to the computer over USB (the Looper's audio input),
// so the note can be read on the screen while looping, without looking down at the pedal. YIN (de Cheveigné and
// Kawahara, 2002): the cumulative mean normalised difference, its first dip under a threshold, refined with a parabola.
// Plain functions, no DOM: tests/js/tuner.mjs checks them with made-up strings.

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
// LOW_HZ 40: A1 (55 Hz, a 7-string in drop A) and F#1 (46 Hz, an 8-string) fit in the page's 4096-sample buffer.
const LOW_HZ = 40, HIGH_HZ = 1400, THRESHOLD = 0.15, SILENCE_RMS = 0.004;

/** The fundamental of buf (Float32Array of samples) in Hz, or null when it is too quiet or not a clear note. */
export function detectPitch(buf, rate) {
  const n = buf.length; let rms = 0;
  for (let i = 0; i < n; i++) rms += buf[i] * buf[i];
  if (Math.sqrt(rms / n) < SILENCE_RMS) return null;
  const minLag = Math.max(2, Math.floor(rate / HIGH_HZ)), maxLag = Math.min(Math.floor(rate / LOW_HZ), Math.floor(n / 2));
  const w = n - maxLag - 1, cm = new Float32Array(maxLag + 2), d = new Float32Array(maxLag + 2);
  let run = 0; cm[0] = 1;
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    let s = 0;
    for (let i = 0; i < w; i++) { const v = buf[i] - buf[i + tau]; s += v * v; }
    d[tau] = s; run += s; cm[tau] = run ? s * tau / run : 1;
  }
  let tau = -1;
  for (let t = minLag; t <= maxLag; t++) {
    if (cm[t] < THRESHOLD) { while (t + 1 <= maxLag && cm[t + 1] < cm[t]) t++; tau = t; break; }
  }
  // A dip still falling at the longest lag searched is a note below LOW_HZ: say nothing rather than the lowest note
  // (55 Hz with a 60 Hz floor read as B1, −49 cents).
  if (tau < 0 || tau >= maxLag) return null;
  // The parabola goes through the raw difference: the normalised one leans toward longer lags (sharp notes read flat).
  const a = d[tau - 1], b = d[tau], c = d[tau + 1], den = a - 2 * b + c;
  const shift = den ? (a - c) / (2 * den) : 0;
  return rate / (tau + (Math.abs(shift) < 1 ? shift : 0));
}

/** Note name, octave and cents off (−50…+50) of a frequency, against A4 = ref Hz. */
export function noteOf(hz, ref = 440) {
  const n = 12 * Math.log2(hz / ref) + 69, near = Math.round(n);
  return { name: NOTE_NAMES[((near % 12) + 12) % 12], octave: Math.floor(near / 12) - 1, cents: (n - near) * 100, midi: near };
}
