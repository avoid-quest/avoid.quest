# What the decoder does with each format, and which streams have sound in the graph
load "http://localhost:8770/?isolate=credentialless" 0
echo "credentialless: $(js 'const s = await probe.support(); return { isolated: s.crossOriginIsolated, sab: s.has.SharedArrayBuffer, shared: s.sharedWasmMemory, worker: s.inWorker }')"
echo "an element without crossOrigin, credentialless: $(js "return probe.element('https://icecast.lyl.live/live', 4, { cors: false })")"
load "http://localhost:8770/?isolate=require-corp" 0
echo "support: $(js 'return probe.support()')"
echo "an element without crossOrigin, require-corp: $(js "return probe.element('https://icecast.lyl.live/live', 4, { cors: false })")"
for a in '"sine-44100.mp3","mp3"' '"sine-48000.mp3","mp3"' '"sine-44100.aac","mp4a.40.2"' '"sine-48000.aac","mp4a.40.2"' '"sine-48000.opus","opus"' '"sine-44100-he.aac","mp4a.40.5",{rate:9000}' '"sine-48000-he.aac","mp4a.40.5",{rate:9000}' '"sine-44100.aac","mp4a.40.2",{raw:true,config:{description:new Uint8Array([0x12,0x10])}}'; do
  echo "decode $a: $(js "return probe.decode($a)")"
done
for a in '"mp4a.40.5"' '"mp4a.40.2"' '"mp4a.40.5",{config:{sampleRate:44100}}' '"mp4a.40.5",{raw:true,config:{sampleRate:22050,description:new Uint8Array([0x2b,0x92,0x08])}}' '"mp4a.40.5",{raw:true,config:{sampleRate:44100,description:new Uint8Array([0x2b,0x92,0x08])}}'; do
  echo "he-aac $a: $(js "return probe.upperBand('noise-44100-he.aac', $a)")"
done
load "http://localhost:8770/" 0
L=http://localhost:8770
for a in "$L/audio/two-tones.mp3" "$L/live/two-tones.mp3" "$L/live/two-tones.aac" "$L/live/two-tones.mp3?length=1073741823" "$L/live/two-tones.mp3?length=1073741823&range=1" "$L/live/two-tones.aac?length=1073741823&range=1" https://stream.radioparadise.com/aac-128; do
  echo "series $a: $(js "return probe.series('$a', 20)")"
done
for a in "$L/live/two-tones.mp3" https://icecast.lyl.live/live https://stream.radioalhara.net/ra https://cashmereradio.out.airtime.pro/cashmereradio_b https://stream-relay-geo.ntslive.net/stream; do
  echo "element $a: $(js "return probe.element('$a', 6)")"
  echo "mse $a: $(js "return probe.mse('$a', 6)")"
done
echo "MediaSource by name: $(js "return probe.mse('$L/live/two-tones.mp3', 5, { managed: false })")"
