// What goes to the speakers, over three seconds: its level, and how much of it lies below 1 kHz and above 2 kHz (dB, only to compare)
const sums = [0, 0, 0]; let n = 0; const live = __lab.outputs.map((o) => { o.analyser.smoothingTimeConstant = 0; return o; });
for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 100)); let all = 0, low = 0, high = 0;
  for (const { analyser: a, context } of live) { const t = new Float32Array(a.fftSize), f = new Float32Array(a.frequencyBinCount), step = context.sampleRate / a.fftSize; a.getFloatTimeDomainData(t); for (const v of t) all += (v * v) / t.length; a.getFloatFrequencyData(f); for (let j = 1; j < f.length; j++) { const p = 10 ** (f[j] / 10); if (j * step < 1000) low += p; else if (j * step > 2000) high += p; } }
  sums[0] += all; sums[1] += low; sums[2] += high; n++; }
const db = (v) => (v > 0 ? Math.round(100 * Math.log10(v / n)) / 10 : null); return { level: db(sums[0]), below1k: db(sums[1]), above2k: db(sums[2]), aboveAgainstBelow: sums[1] > 0 && sums[2] > 0 ? Math.round(100 * Math.log10(sums[2] / sums[1])) / 10 : null };
