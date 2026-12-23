import { compare, runModel } from '../vendor/frost/web/converter/model.js';

const TARGET_RMS = 0.05;
const MIN_RMS = 0.022;
const MAX_PEAK = 0.62;
export const MAX_TIMBRE_ERROR_DB = 8.5;

function stats(input, output) {
  let peak = 0;
  let inputPeak = 0;
  for (const sample of input) inputPeak = Math.max(inputPeak, Math.abs(sample));
  const threshold = inputPeak * 0.18;
  let energy = 0;
  let count = 0;
  for (let i = 0; i < output.length; i++) {
    const level = Math.abs(output[i]);
    peak = Math.max(peak, level);
    if (Math.abs(input[i]) >= threshold) {
      energy += level * level;
      count++;
    }
  }
  return { peak, rms: Math.sqrt(energy / count) };
}

export function calibrateOutput(normal, loud) {
  if (!(normal.rms > 0) || !(Math.max(normal.peak, loud.peak) > 0)) return null;
  const gain = Math.min(4, TARGET_RMS / normal.rms, MAX_PEAK / Math.max(normal.peak, loud.peak));
  const level = Math.floor(500 * Math.sqrt(gain)) / 10;
  const gainAtLevel = (level / 50) ** 2;
  const rms = normal.rms * gainAtLevel;
  return Number.isFinite(rms) && rms >= MIN_RMS ? { level, rms } : null;
}

export function evaluateCapture(model, clips) {
  const rendered = clips.map(({ input, target }) => {
    const output = runModel(model, input);
    return { output, target, fit: stats(input, output), expected: stats(input, target) };
  });
  const [normal, loud] = rendered;
  const calibration = calibrateOutput(normal.fit, loud.fit);
  const gain = normal.expected.rms / normal.fit.rms;
  if (!calibration || !Number.isFinite(gain) || gain <= 0) return null;
  // Remove only the overall level error. Keeping one scale for both clips still tests gain response.
  const perceptualError = Math.max(...rendered.map(({ target, output }) => compare(target, output.map(v => v * gain)).mel_db));
  const levelError = Math.abs(20 * Math.log10(loud.fit.rms * gain / loud.expected.rms));
  if (!Number.isFinite(perceptualError) || perceptualError > MAX_TIMBRE_ERROR_DB ||
      !Number.isFinite(levelError) || levelError > 6) return null;
  return { ...calibration, perceptualError };
}
