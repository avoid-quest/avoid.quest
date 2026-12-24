const probe = {};
const here = location.origin;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const db = (value) => (value > 0 ? Math.round(200 * Math.log10(value)) / 10 : null);
const round = (value, by = 1000) => Math.round(value * by) / by;
probe.taps = [];
document.querySelector("#tap").addEventListener("click", (event) => {
  probe.taps.push({ trusted: event.isTrusted, active: navigator.userActivation?.isActive });
  document.querySelector("#out").textContent = "taps: " + probe.taps.length;
  probe.onTap?.();
});

// MARK: What is there
probe.support = async () => {
  const has = {};
  for (const name of ["AudioDecoder", "AudioWorklet", "ManagedMediaSource", "MediaSource", "SharedArrayBuffer", "AudioContext", "OfflineAudioContext", "ReadableStream"]) has[name] = name in globalThis;
  const codecs = {};
  const asc = { "mp4a.40.2": [0x12, 0x10] };
  for (const [label, config] of Object.entries({
    "mp3 44.1": { codec: "mp3", sampleRate: 44100, numberOfChannels: 2 },
    "mp3 48": { codec: "mp3", sampleRate: 48000, numberOfChannels: 2 },
    "aac-lc adts 44.1": { codec: "mp4a.40.2", sampleRate: 44100, numberOfChannels: 2 },
    "aac-lc adts 48": { codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2 },
    "aac-lc with description": { codec: "mp4a.40.2", sampleRate: 44100, numberOfChannels: 2, description: new Uint8Array(asc["mp4a.40.2"]) },
    "he-aac adts 44.1": { codec: "mp4a.40.5", sampleRate: 44100, numberOfChannels: 2 },
    "he-aac adts 48": { codec: "mp4a.40.5", sampleRate: 48000, numberOfChannels: 2 },
    "he-aac v2 adts 44.1": { codec: "mp4a.40.29", sampleRate: 44100, numberOfChannels: 2 },
    opus: { codec: "opus", sampleRate: 48000, numberOfChannels: 2 },
    flac: { codec: "flac", sampleRate: 44100, numberOfChannels: 2, description: new Uint8Array(42) },
    vorbis: { codec: "vorbis", sampleRate: 44100, numberOfChannels: 2, description: new Uint8Array(10) },
  })) {
    try { codecs[label] = (await AudioDecoder.isConfigSupported(config)).supported; } catch (error) { codecs[label] = String(error); }
  }
  const mse = globalThis.ManagedMediaSource ?? globalThis.MediaSource;
  const mseTypes = Object.fromEntries(["audio/mpeg", "audio/aac", 'audio/mp4; codecs="mp4a.40.2"', 'audio/mp4; codecs="mp3"', 'audio/webm; codecs="opus"'].map((type) => [type, mse?.isTypeSupported(type)]));
  const inWorker = await new Promise((resolve) => {
    const worker = new Worker(URL.createObjectURL(new Blob(["postMessage({decoder: typeof AudioDecoder, sab: typeof SharedArrayBuffer, isolated: self.crossOriginIsolated})"])));
    worker.onmessage = ({ data }) => resolve(data);
    worker.onerror = (event) => resolve(String(event.message));
  });
  let threads;
  try { const memory = new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true }); threads = memory.buffer.constructor.name; } catch (error) { threads = String(error); }
  return { userAgent: navigator.userAgent, has, codecs, mseTypes, inWorker, isSecureContext, crossOriginIsolated, sharedWasmMemory: threads, audioSession: navigator.audioSession?.type ?? null, cores: navigator.hardwareConcurrency };
};

// MARK: Frames out of bytes
const mp3Rates = [[11025, 12000, 8000], null, [22050, 24000, 16000], [44100, 48000, 32000]];
const mp3Bits1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const mp3Bits2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const readers = {
  mp3(b, i) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
    const version = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, bits = b[i + 2] >> 4, rate = mp3Rates[version]?.[(b[i + 2] >> 2) & 3];
    if (layer !== 1 || !rate || bits === 0 || bits === 15) return null;
    const samples = version === 3 ? 1152 : 576;
    return { size: Math.floor(((samples / 8) * (version === 3 ? mp3Bits1 : mp3Bits2)[bits] * 1000) / rate) + ((b[i + 2] >> 1) & 1), rate, samples, channels: b[i + 3] >> 6 === 3 ? 1 : 2, head: 4 };
  },
  aac(b, i) {
    if (b[i] !== 0xff || (b[i + 1] & 0xf6) !== 0xf0) return null;
    const rate = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000][(b[i + 2] >> 2) & 15];
    const size = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
    if (!rate || size < 8) return null;
    return { size, rate, samples: 1024, channels: ((b[i + 2] & 1) << 2) | (b[i + 3] >> 6), head: b[i + 1] & 1 ? 7 : 9, object: (b[i + 2] >> 6) + 1 };
  },
};
/** Takes pieces, gives whole frames. A frame counts once the next one's header stands where it should. */
class Frames {
  constructor(kind) { this.read = readers[kind]; this.rest = new Uint8Array(0); this.skipped = 0; this.first = null; }
  push(piece) {
    const b = new Uint8Array(this.rest.length + piece.length);
    b.set(this.rest); b.set(piece, this.rest.length);
    const frames = [];
    let i = 0;
    while (i + 10 < b.length) {
      const now = this.read(b, i);
      if (!now) { i++; this.skipped++; continue; }
      if (i + now.size + 10 > b.length) break;
      if (!this.read(b, i + now.size)) { i++; this.skipped++; continue; }
      this.first ??= now;
      frames.push({ ...now, data: b.slice(i, i + now.size) });
      i += now.size;
    }
    this.rest = b.slice(i);
    return frames;
  }
}
/** Packets of an Ogg file (whole file). */
function oggPackets(b) {
  const packets = [];
  let i = 0, open = [];
  while (i + 27 <= b.length) {
    const count = b[i + 26];
    let at = i + 27 + count;
    for (let s = 0; s < count; s++) {
      const size = b[i + 27 + s];
      open.push(b.subarray(at, at + size)); at += size;
      if (size < 255) { packets.push(new Uint8Array(open.flatMap((part) => [...part]))); open = []; }
    }
    i = at;
  }
  return packets;
}
function planes(data) {
  const all = [];
  for (let channel = 0; channel < data.numberOfChannels; channel++) {
    const out = new Float32Array(data.numberOfFrames);
    data.copyTo(out, { planeIndex: channel, format: "f32-planar" });
    all.push(out);
  }
  return all;
}

// MARK: A file decoded frame by frame, as it comes
probe.decode = async (file, codec, { kind = codec === "mp3" ? "mp3" : "aac", raw = false, config = {}, rate = 60000 } = {}) => {
  const pcm = [];
  let format, outRate, error = null, frameCount = 0, firstOut = null, timestamps = [];
  const started = performance.now();
  const decoder = new AudioDecoder({
    output(data) {
      firstOut ??= performance.now() - started;
      format = data.format; outRate = data.sampleRate; timestamps.push(data.timestamp);
      pcm.push(planes(data)); data.close();
    },
    error(problem) { error ??= String(problem); },
  });
  let configured = false, time = 0;
  const give = (frame) => {
    if (error || decoder.state === "closed") return;
    if (!configured) { decoder.configure({ codec, sampleRate: frame.rate, numberOfChannels: frame.channels, ...config }); configured = true; }
    decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(time), duration: Math.round((frame.samples / frame.rate) * 1e6), data: raw ? frame.data.subarray(frame.head) : frame.data }));
    time += (frame.samples / frame.rate) * 1e6; frameCount++;
  };
  const response = await fetch(`${here}/audio/${file}?rate=${rate}`);
  const reader = response.body.getReader();
  const frames = new Frames(kind);
  let ogg = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (codec === "opus") ogg.push(...value); else for (const frame of frames.push(value)) give(frame);
    }
    if (codec === "opus") for (const packet of oggPackets(new Uint8Array(ogg)).slice(2)) give({ data: packet, rate: 48000, samples: 960, channels: 2 });
    if (decoder.state === "configured") await decoder.flush();
  } catch (problem) { error ??= String(problem); }
  const left = join(pcm.map((block) => block[0]));
  return { file, codec, raw, error, frameCount, outBlocks: pcm.length, format, outRate, channels: pcm[0]?.length, seconds: round(left.length / (outRate || 1)), firstOutMs: firstOut && Math.round(firstOut), ...sine(left, outRate, 1000) };
};
function join(blocks) {
  const all = new Float32Array(blocks.reduce((sum, block) => sum + block.length, 0));
  let at = 0;
  for (const block of blocks) { all.set(block, at); at += block.length; }
  return all;
}
/** Level of a sine that was 0.25 loud, and the largest thing in it that isn't the sine (jumps, clicks). */
function sine(samples, rate, hertz) {
  if (!samples.length) return {};
  const block = Math.round(rate / 100), parts = [];
  for (let from = 0; from + block <= samples.length; from += block) {
    let re = 0, im = 0;
    for (let i = 0; i < block; i++) { const phase = (2 * Math.PI * hertz * (from + i)) / rate; re += samples[from + i] * Math.sin(phase); im += samples[from + i] * Math.cos(phase); }
    re *= 2 / block; im *= 2 / block;
    let worst = 0;
    for (let i = 0; i < block; i++) { const phase = (2 * Math.PI * hertz * (from + i)) / rate; worst = Math.max(worst, Math.abs(samples[from + i] - re * Math.sin(phase) - im * Math.cos(phase))); }
    parts.push({ level: Math.hypot(re, im), phase: Math.atan2(im, re), worst });
  }
  // The first and last 0.2 s are the codec's own start and end.
  const steady = parts.slice(20, -20);
  const levels = steady.map((part) => part.level).sort((a, b) => a - b);
  let phaseJump = 0;
  for (let i = 1; i < steady.length; i++) { const turn = Math.abs(steady[i].phase - steady[i - 1].phase); phaseJump = Math.max(phaseJump, Math.min(turn, 2 * Math.PI - turn)); }
  return { levelOffDb: round(20 * Math.log10(levels[levels.length >> 1] / 0.25), 100), minDb: round(20 * Math.log10(levels[0] / 0.25), 100), maxDb: round(20 * Math.log10(levels.at(-1) / 0.25), 100), worstResidualDb: db(Math.max(...steady.map((part) => part.worst)) / 0.25), largestPhaseJumpDeg: round((phaseJump * 180) / Math.PI, 10) };
}

// MARK: A live station: fetch, AudioDecoder, worklet queue, analyser, gain 0
probe.live = async (address, seconds, { startAt = 1, codec, context: options } = {}) => {
  const began = performance.now(), since = () => Math.round(performance.now() - began);
  const result = { address, first: {} };
  const abort = new AbortController();
  let response;
  try { response = await fetch(address, { signal: abort.signal, cache: "no-store" }); } catch (error) { return { address, fetch: String(error), afterMs: since() }; }
  result.first.headersMs = since();
  Object.assign(result, { status: response.status, type: response.headers.get("content-type"), responseType: response.type });
  if (!response.ok || !response.body) return result;
  const kind = /aac/.test(result.type) ? "aac" : "mp3";
  const frames = new Frames(kind);
  const reader = response.body.getReader();
  const pieces = []; let bytes = 0, lastPiece = null, longest = 0, error = null, decoded = 0, format, outRate;
  let context, node, analyser, stats = {};
  const waiting = [];
  const decoder = new AudioDecoder({
    output(data) {
      result.first.decodedMs ??= since();
      format = data.format; outRate = data.sampleRate; decoded += data.numberOfFrames;
      const block = planes(data); data.close();
      if (node) node.port.postMessage(block, block.map((part) => part.buffer)); else waiting.push(block);
    },
    error(problem) { error ??= String(problem) + " @" + since(); },
  });
  let time = 0, configured = false;
  const start = async (rate) => {
    context = new AudioContext({ sampleRate: rate, ...options });
    result.stateAtStart = context.state;
    await context.audioWorklet.addModule("queue-worklet.js");
    const made = new AudioWorkletNode(context, "queue", { outputChannelCount: [2], processorOptions: { startAt: startAt * rate } });
    made.port.onmessage = ({ data }) => { stats = data; };
    analyser = new AnalyserNode(context, { fftSize: 2048 });
    const silent = new GainNode(context, { gain: 0 });
    made.connect(analyser).connect(silent).connect(context.destination);
    node = made;
    for (const block of waiting.splice(0)) node.port.postMessage(block, block.map((part) => part.buffer));
    result.stateAfterResume = await Promise.race([context.resume().then(() => context.state), wait(3000).then(() => "resume() still waits: " + context.state)]);
  };
  const samples = new Float32Array(2048);
  const watch = setInterval(() => {
    if (!analyser || result.first.soundMs) return;
    analyser.getFloatTimeDomainData(samples);
    if (samples.some((sample) => Math.abs(sample) > 0.001)) result.first.soundMs = since();
  }, 10);
  probe.now = () => ({ at: since(), bytes, pieces: pieces.length, stats, error, state: context?.state, longest: Math.round(longest) });
  const depths = [];
  const depthTimer = setInterval(() => { if (stats.queued !== undefined) depths.push(round(stats.queued, 100)); }, 5000);
  let ended = null;
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) { ended = since(); break; }
      const now = performance.now();
      if (lastPiece !== null) longest = Math.max(longest, now - lastPiece);
      lastPiece = now; result.first.byteMs ??= since();
      bytes += value.length; pieces.push(value.length);
      for (const frame of frames.push(value)) {
        if (!configured) {
          configured = true;
          result.format = { kind, rate: frame.rate, channels: frame.channels, object: frame.object, frameBytes: frame.size };
          const name = codec ?? (kind === "mp3" ? "mp3" : "mp4a.40.2");
          decoder.configure({ codec: name, sampleRate: frame.rate, numberOfChannels: frame.channels || 2 });
          result.codec = name;
        }
        if (decoder.state !== "configured") continue;
        decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(time), data: frame.data }));
        time += (frame.samples / frame.rate) * 1e6;
      }
      if (!context && outRate) start(outRate).catch((problem) => { error ??= String(problem); });
    }
  })().catch((problem) => { if (!abort.signal.aborted) error ??= String(problem) + " @" + since(); });
  await Promise.race([wait(seconds * 1000), reading.then(() => wait(1500))]);
  clearInterval(watch); clearInterval(depthTimer);
  const total = since();
  abort.abort();
  if (decoder.state !== "closed") decoder.close();
  await context?.close();
  const sorted = [...pieces].sort((a, b) => a - b);
  return { ...result, error, ended, seconds: round(total / 1000, 10), kilobytes: Math.round(bytes / 1024), pieces: pieces.length, pieceBytes: { min: sorted[0], median: sorted[sorted.length >> 1], max: sorted.at(-1), firstTen: pieces.slice(0, 10) }, longestWaitMs: Math.round(longest), skippedBytes: frames.skipped, decodedFormat: format, decodedRate: outRate, decodedSeconds: round(decoded / (outRate || 1), 10), contextRate: context?.sampleRate, played: stats.played && round(stats.played, 10), gaps: stats.gaps, missingMs: stats.missing !== undefined ? round((stats.missing / outRate) * 1000, 10) : null, clockSkips: stats.skipped, quietestSecondDb: stats.quietest !== undefined ? db(stats.quietest) : null, queueSeconds: { first: depths[0], min: Math.min(...depths), last: depths.at(-1) } };
};

// MARK: The controls: the same through an element
async function hear(element, seconds, { muted = false } = {}) {
  const context = new AudioContext();
  const node = context.createMediaElementSource(element);
  const analyser = new AnalyserNode(context, { fftSize: 8192 });
  const silent = new GainNode(context, { gain: 0 });
  node.connect(analyser).connect(silent).connect(context.destination);
  element.muted = muted;
  const errors = [];
  element.addEventListener("error", () => errors.push(element.error?.message || "code " + element.error?.code));
  await Promise.race([context.resume(), wait(1000)]);
  await Promise.race([element.play().catch((error) => errors.push(String(error))), wait(12000)]);
  const samples = new Float32Array(8192);
  let peak = 0, loudest = 0, firstSoundMs = null;
  const began = performance.now(), from = element.currentTime;
  while (performance.now() - began < seconds * 1000) {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) { sum += sample * sample; peak = Math.max(peak, Math.abs(sample)); }
    loudest = Math.max(loudest, Math.sqrt(sum / samples.length));
    if (peak > 0.0005) firstSoundMs ??= Math.round(performance.now() - began);
    await wait(50);
  }
  const result = { context: context.state, rate: context.sampleRate, paused: element.paused, readyState: element.readyState, duration: String(element.duration), clockMoved: round(element.currentTime - from, 100), overSeconds: seconds, analyserRms: db(loudest), analyserPeak: db(peak), firstSoundMs, errors };
  element.pause(); element.removeAttribute("src"); element.srcObject = null; element.load();
  await context.close();
  return result;
}
probe.element = async (address, seconds = 6, options = {}) => {
  const element = new Audio();
  if (options.cors !== false) element.crossOrigin = "anonymous";
  element.src = address;
  return { address, way: "element", ...options, ...(await hear(element, seconds, options)) };
};
probe.mse = async (address, seconds = 6, options = {}) => {
  const Source = options.managed === false ? globalThis.MediaSource : globalThis.ManagedMediaSource ?? globalThis.MediaSource;
  if (!Source) return { address, way: "mse", error: "there is none" };
  const element = new Audio();
  element.disableRemotePlayback = true;
  const source = new Source();
  const abort = new AbortController();
  let appended = 0, problem = null;
  source.addEventListener("sourceopen", async () => {
    try {
      const response = await fetch(address, { signal: abort.signal });
      const type = options.type ?? response.headers.get("content-type");
      const buffer = source.addSourceBuffer(type);
      if (options.sequence !== false && buffer.mode !== "sequence") try { buffer.mode = "sequence"; } catch {}
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer.appendBuffer(value);
        await new Promise((resolve, reject) => { buffer.addEventListener("updateend", resolve, { once: true }); buffer.addEventListener("error", () => reject(new Error("appending failed")), { once: true }); });
        appended += value.length;
      }
    } catch (error) { if (!abort.signal.aborted) problem ??= String(error); }
  }, { once: true });
  element.src = URL.createObjectURL(source);
  const heard = await hear(element, seconds, options);
  abort.abort();
  return { address, way: Source.name, ...options, ...heard, appendedKb: Math.round(appended / 1024), problem };
};

// MARK: The context
probe.context = async () => {
  const plain = new AudioContext();
  const before = plain.state;
  const after = await Promise.race([plain.resume().then(() => plain.state), wait(1500).then(() => "resume() still waits: " + plain.state)]);
  const from = plain.currentTime;
  await wait(500);
  const result = { gesture: navigator.userActivation?.isActive, before, after, rate: plain.sampleRate, clockMoved: round(plain.currentTime - from), baseLatency: plain.baseLatency, outputLatency: plain.outputLatency, maxChannels: plain.destination.maxChannelCount, session: navigator.audioSession?.type ?? null, sessionState: navigator.audioSession?.state ?? null };
  await plain.close();
  for (const rate of [44100, 48000]) {
    const context = new AudioContext({ sampleRate: rate });
    await Promise.race([context.resume(), wait(1000)]);
    const start = context.currentTime;
    const at = performance.now();
    await wait(2000);
    result["at" + rate] = { rate: context.sampleRate, state: context.state, speed: round((context.currentTime - start) / ((performance.now() - at) / 1000)) };
    await context.close();
  }
  return result;
};
/** HE-AAC of white noise: how much of it is left above the core's own band? */
probe.upperBand = async (file, codec, { raw = false, config = {} } = {}) => {
  const pcm = []; let outRate, error = null;
  const decoder = new AudioDecoder({ output(data) { outRate = data.sampleRate; pcm.push(planes(data)[0]); data.close(); }, error(problem) { error ??= String(problem); } });
  const bytes = new Uint8Array(await (await fetch(`${here}/audio/${file}`)).arrayBuffer());
  const all = new Frames("aac").push(bytes);
  try {
    decoder.configure({ codec, sampleRate: all[0].rate, numberOfChannels: 2, ...config });
    let time = 0;
    for (const frame of all) { decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(time), data: raw ? frame.data.subarray(frame.head) : frame.data })); time += (1024 / frame.rate) * 1e6; }
    await decoder.flush();
  } catch (problem) { error ??= String(problem); }
  const samples = join(pcm), band = [0, 0];
  if (samples.length) {
    const context = new OfflineAudioContext(1, samples.length, outRate), buffer = context.createBuffer(1, samples.length, outRate);
    buffer.copyToChannel(samples, 0);
    for (const [i, type] of ["lowpass", "highpass"].entries()) {
      const one = new OfflineAudioContext(1, samples.length, outRate), source = new AudioBufferSourceNode(one, { buffer });
      let last = source;
      for (let n = 0; n < 4; n++) last = last.connect(new BiquadFilterNode(one, { type, frequency: Math.min(12000, outRate / 2 - 1), Q: 0.7 }));
      last.connect(one.destination); source.start();
      const out = (await one.startRendering()).getChannelData(0);
      band[i] = Math.sqrt(out.reduce((sum, sample) => sum + sample * sample, 0) / out.length);
    }
  }
  return { file, codec, raw, config: { ...config, description: config.description && [...config.description].map((n) => n.toString(16)).join(" ") }, headerRate: all[0].rate, error, outRate, seconds: round(samples.length / (outRate || 1), 100), below12kDb: db(band[0]), above12kDb: db(band[1]) };
};
/** The level of each second, for something that may stop on its way. */
probe.series = async (address, seconds, { rate, blob = false, analysers = 1, taps = 0 } = {}) => {
  const context = new AudioContext(rate ? { sampleRate: rate } : {});
  const element = new Audio();
  element.crossOrigin = "anonymous";
  element.src = blob ? URL.createObjectURL(await (await fetch(address)).blob()) : address;
  const node = context.createMediaElementSource(element);
  const analyser = new AnalyserNode(context, { fftSize: 32768 });
  node.connect(analyser).connect(new GainNode(context, { gain: 0 })).connect(context.destination);
  await context.resume();
  await element.play();
  const samples = new Float32Array(32768), levels = [];
  for (let second = 0; second < seconds; second++) {
    await wait(1000);
    analyser.getFloatTimeDomainData(samples);
    levels.push(db(Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)));
  }
  const result = { address, rate: context.sampleRate, blob, clock: round(element.currentTime, 10), levels: levels.join(" ") };
  element.pause(); await context.close();
  return result;
};
window.probe = probe;
