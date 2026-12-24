// What comes out of each node that goes to the speakers: its strongest tones, once from 60 to 1000 Hz and once above 2 kHz
const out = {};
for (const [i, o] of __lab.outputs.entries()) {
  const a = o.analyser, f = new Float32Array(a.frequencyBinCount), step = o.context.sampleRate / a.fftSize; a.smoothingTimeConstant = 0;
  a.getFloatFrequencyData(f); await new Promise((r) => setTimeout(r, 400)); a.getFloatFrequencyData(f);
  const best = (lo, hi) => { let top = Math.round(lo / step); for (let j = top; j < hi / step; j++) if (f[j] > f[top]) top = j; return [Math.round(top * step), Math.round(f[top])]; };
  let tones = 0; for (let j = 4; j < f.length - 4; j++) if (f[j] > -90 && f[j] >= Math.max(...f.slice(j - 4, j + 5))) tones++;
  if (best(20, 12000)[1] > -140) out["out" + i] = { low: best(60, 1000), high: best(2000, 12000), tones };
}
return out;
