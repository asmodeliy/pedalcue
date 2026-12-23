import { parseCapture } from "./nam-input.mjs";
import { fitRecord, renderTeacher } from '../vendor/frost/web/converter/convert.js';
import { loadNam, renderNamBlocks } from '../vendor/frost/web/converter/nam.js';
import { resamplePoly } from '../vendor/frost/web/converter/dsp.js';
import { heldout } from '../vendor/frost/web/converter/signals.js';
import { evaluateCapture } from './nam-quality.mjs';

// precise: the Frost editor's own settings (90 s of training audio, 1500 steps). On the test
// capture it came closer to the original (3.57 dB against 3.70) and took about nine times longer.
self.onmessage = async ({ data: { bytes, name, precise = true } }) => {
  try {
    const nam = parseCapture(bytes);
    const { net, sampleRate, info } = loadNam(nam);
    if (![44100, 48000, 96000].includes(sampleRate) || !net.ch || net.ch > 64 ||
        !Number.isFinite(info.receptiveField) || info.receptiveField > sampleRate ||
        !net.scale || !Number.isFinite(net.scale)) throw new Error('Unsupported A2 capture');
    let last = -1;
    const { sig, inputGain } = renderTeacher(nam, precise ? {} : { trainSeconds: 12 }, ({ progress }) => {
      const percent = Math.floor(progress * 100);
      if (percent >= last + 5) {
        last = percent;
        self.postMessage({ stage: 'rendering', percent });
      }
    });
    const { attacks, sustained } = heldout(sampleRate);
    const toPedal = x => sampleRate === 44100 ? x : resamplePoly(x, 44100, sampleRate);
    const clips = [sustained, attacks].map((clip, index) => {
      let peak = 0;
      for (const sample of clip) peak = Math.max(peak, Math.abs(sample));
      const signal = clip.map(sample => sample * (index === 0 ? 0.20 : 0.55) / peak);
      return { input: toPedal(signal), target: toPedal(renderNamBlocks(net, signal.map(sample => sample * inputGain))) };
    });
    for (const steps of precise ? [1500] : [64, 128]) {
      const retry = !precise && steps > 64;
      self.postMessage({ stage: 'fitting', retry });
      const { record, model } = await fitRecord(sig, name, precise ? { steps } : { steps, segment: 8192, batch: 4 }, event => {
        if (event.stage === 'refine' && event.step % 8 === 0) {
          self.postMessage({ stage: 'fitting', retry, percent: Math.floor(100 * event.step / event.steps) });
        }
      });
      self.postMessage({ stage: 'checking' });
      const result = evaluateCapture(model, clips);
      if (result) {
        self.postMessage({ stage: 'done', record, ...result }, [record.buffer]);
        return;
      }
    }
    self.postMessage({ stage: 'quality_rejected' });
  } catch (error) {
    self.postMessage({ stage: 'error', message: error.message });
  }
};
