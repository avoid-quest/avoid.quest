# A context and its worklet when the app goes to the background for ten seconds and comes back
start='
  const context = new AudioContext(); window.c = context; window.events = [];
  const note = (what) => events.push([Math.round(performance.now() / 100) / 10, what, context.state, navigator.audioSession?.state ?? null]);
  context.onstatechange = () => note("state"); document.addEventListener("visibilitychange", () => note(document.visibilityState));
  navigator.audioSession?.addEventListener?.("statechange", () => note("session"));
  await context.audioWorklet.addModule("queue-worklet.js");
  const code = "registerProcessor(\"count\", class extends AudioWorkletProcessor { constructor() { super(); this.n = 0; this.port.onmessage = () => this.port.postMessage([this.n, currentTime]); } process() { this.n++; return true; } })";
  await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
  const count = new AudioWorkletNode(context, "count"); count.connect(context.destination); window.count = count;
  const tone = new OscillatorNode(context, { frequency: 440 }), level = new GainNode(context, { gain: 0.1 }); window.a = new AnalyserNode(context); tone.connect(level).connect(a).connect(context.destination); tone.start();
  await context.resume(); note("started");'
now='const n = () => Promise.race([new Promise((r) => { count.port.onmessage = ({ data }) => r(data); count.port.postMessage(0); }), new Promise((r) => setTimeout(() => r("the worklet does not answer"), 1000))]); const f = new Float32Array(2048); const one = await n(); await new Promise((r) => setTimeout(r, 1000)); const two = await n(); a.getFloatTimeDomainData(f); return { state: c.state, session: navigator.audioSession?.state ?? null, type: navigator.audioSession?.type ?? null, blocksIn1s: two[0] - one[0], clock: c.currentTime, peak: Math.max(...f), events }'
for type in auto playback; do
  echo "== audioSession.type = $type"
  load "http://localhost:8770/" 1
  js "if (navigator.audioSession) navigator.audioSession.type = '$type'; probe.onTap = () => { probe.onTap = null; window.started = (async () => { $start })(); }; return navigator.audioSession?.type ?? null"
  press "Tap me"; js 'await started; return "started"'; echo "running: $(js "$now")"
  finger /home; echo; sleep 3; echo "in the background, asked from outside: $(T=6 js "$now" 2>&1)"; sleep 7
  finger /front; echo; sleep 2
  echo "back: $(js "$now")"
  echo "resume() without a tap: $(js 'return Promise.race([c.resume().then(() => c.state, String), new Promise((r) => setTimeout(() => r("still waits: " + c.state), 3000))])')"
  echo "then: $(js "$now")"
  js 'probe.onTap = () => { window.again = c.resume().then(() => c.state, String); }; return 1' > /dev/null; press "Tap me"
  echo "resume() in a tap: $(js 'return Promise.race([again, new Promise((r) => setTimeout(() => r("still waits: " + c.state), 3000))])')"
  echo "at last: $(js "$now")"; picture "context-$type"
done
# A live station the same way: does fetch go on, and does the queue run dry?
load "http://localhost:8770/" 0
js "window.run = probe.live('http://localhost:8770/live/two-tones.mp3', 45); return 1"; sleep 8; echo "live before: $(js 'return probe.now()')"
finger /home; sleep 10; finger /front; echo; sleep 1; echo "live just back: $(js 'return probe.now()')"; sleep 8; echo "live 8 s later: $(js 'return probe.now()')"
echo "live at the end: $(js 'return run')"
