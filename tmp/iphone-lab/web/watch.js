// Runs before a page's own scripts. It only listens: it remembers media elements and contexts, and hangs an
// analyser beside each element's source node and beside whatever goes to a context's speakers.
(() => {
  if (!window.AudioWorklet) return; // Not a secure page: there are no worklets.
  const lab = { contexts: [], elements: new Set(), sources: [], outputs: [], worklets: [] };
  Object.defineProperty(window, "__lab", { value: lab });
  const analyserOf = (context, node, channel) => {
    const analyser = new AnalyserNode(context, { fftSize: 8192 });
    connect.call(node, analyser, channel ?? 0);
    return analyser;
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode && !lab.outputs.some((out) => out.node === this)) {
      lab.outputs.push({ node: this, context: this.context, analyser: analyserOf(this.context, this) });
    }
    return connect.call(this, to, ...rest);
  };
  const RealContext = window.AudioContext;
  window.AudioContext = new Proxy(RealContext, {
    construct(target, args, self) {
      const context = Reflect.construct(target, args, self);
      lab.contexts.push(context);
      return context;
    },
  });
  const watch = (element, context, node) =>
    lab.sources.push({ element, context, node, analyser: analyserOf(context, node) });
  const create = BaseAudioContext.prototype.createMediaElementSource ?? RealContext.prototype.createMediaElementSource;
  RealContext.prototype.createMediaElementSource = function (element) {
    const node = create.call(this, element);
    watch(element, this, node);
    return node;
  };
  window.MediaElementAudioSourceNode = new Proxy(window.MediaElementAudioSourceNode, {
    construct(target, args, self) {
      const node = Reflect.construct(target, args, self);
      watch(args[1].mediaElement, args[0], node);
      return node;
    },
  });
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    lab.elements.add(this);
    return play.call(this);
  };
  const add = AudioWorklet.prototype.addModule;
  AudioWorklet.prototype.addModule = function (address, ...rest) {
    const entry = { address: String(address).slice(0, 200), state: "loading" };
    lab.worklets.push(entry);
    const done = add.call(this, address, ...rest);
    done.then(() => { entry.state = "loaded"; }, (error) => { entry.state = "failed: " + error; });
    return done;
  };
  const db = (value) => (value > 0 ? Math.round(200 * Math.log10(value)) / 10 : -Infinity);
  /** The loudest RMS (dB) an analyser hears for a while; `null` is digital silence. */
  lab.level = async (analyser, ms = 2000) => {
    const samples = new Float32Array(analyser.fftSize);
    let loudest = 0;
    let peak = 0;
    const end = performance.now() + ms;
    while (performance.now() < end) {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) { sum += sample * sample; peak = Math.max(peak, Math.abs(sample)); }
      loudest = Math.max(loudest, Math.sqrt(sum / samples.length));
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return { rms: loudest ? db(loudest) : null, peak: peak ? db(peak) : null };
  };
  lab.report = async (ms = 2000) => {
    const elements = [...new Set([...lab.elements, ...lab.sources.map((source) => source.element)])];
    const before = elements.map((element) => element.currentTime);
    const [sources, outputs] = await Promise.all([
      Promise.all(lab.sources.map((source) => lab.level(source.analyser, ms))),
      Promise.all(lab.outputs.map((out) => lab.level(out.analyser, ms))),
      new Promise((resolve) => setTimeout(resolve, ms)),
    ]);
    return {
      crossOriginIsolated,
      contexts: lab.contexts.map((c) => ({ state: c.state, rate: c.sampleRate, time: c.currentTime })),
      elements: elements.map((element, i) => ({
        src: (element.currentSrc || "").slice(0, 160), paused: element.paused, muted: element.muted, volume: element.volume,
        readyState: element.readyState, error: element.error?.message, duration: String(element.duration),
        moved: Math.round((element.currentTime - before[i]) * 1000) / 1000, overMs: ms,
        inGraph: lab.sources.some((source) => source.element === element), crossOrigin: element.crossOrigin,
      })),
      sourceLevels: sources, outputLevels: outputs, worklets: lab.worklets,
    };
  };
})();
