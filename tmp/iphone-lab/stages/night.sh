# The address in the file `site` as listeners open it: a pause that hangs up, a faster station, the loudest knob, songs of two platforms with effects.
file() { app --data-binary @- "http://127.0.0.1:8765/eval?gesture=0"; echo; }
tones() { file < web/tones.js; }
bands() { file < web/bands.js; }
turn() { { cat web/turn.js; echo "return await turn('$1','$2');"; } | file; }
effect() { js 'return [...document.querySelectorAll("button")].some(e=>e.textContent.trim()==="Add effect")' | grep -q true || { press Effects; sleep 1; }; press "Add effect"; sleep 2; js 'document.activeElement?.blur(); return 1' > /dev/null; sleep 1; press "js:[...document.querySelectorAll('[role=gridcell]')].find(e=>e.textContent.startsWith('$1'))"; sleep 3; press "$1 enabled"; sleep 1; }
words() { js 'return [...new Set([...document.querySelectorAll("*")].filter((e) => !e.children.length && !/SCRIPT|STYLE/.test(e.tagName) && e.getBoundingClientRect().width > 2 && /Safari|serious|can.t|cannot|couldn|unavailable|failed|error|too slow/i.test(e.textContent)).map((e) => e.textContent.trim().slice(0, 200)))].slice(0, 6)'; }
# How fast the sound's clock runs against the wall's (1 is right), over five seconds
clock() { js 'const c = (window.__lab?.contexts ?? []).filter((x) => x.state === "running").at(-1); if (!c) return "no context"; const a = c.currentTime, t = performance.now(); await new Promise((r) => setTimeout(r, 5000)); return Math.round(1000 * (c.currentTime - a) / ((performance.now() - t) / 1000)) / 1000'; }
elements() { js 'return [...(window.__lab?.elements ?? [])].map((e) => ({ src: (e.getAttribute("src") ?? "").slice(0, 70), paused: e.paused, network: e.networkState, time: Math.round(e.currentTime * 10) / 10 }))'; }
station() { js 'return window.__toneStation'; }
peak() { js 'const l = await Promise.all(__lab.outputs.map((o) => __lab.level(o.analyser, 3000))); return l.filter((x) => x.peak !== null)'; }
# The longest silence out of the page in the next $1 seconds, and what the knob says every 4 of them
holes() { T=90 js "const outs = __lab.outputs; const f = new Float32Array(2048); let longest = 0, since = performance.now(), knob = []; const end = since + $1 * 1000; let next = since; while (performance.now() < end) { let p = 0; for (const o of outs) { o.analyser.getFloatTimeDomainData(f); for (const v of f) p = Math.max(p, Math.abs(v)); } const now = performance.now(); if (p > 0.001) since = now; longest = Math.max(longest, now - since); if (now > next) { next += 4000; knob.push(document.querySelector('[aria-label=\"Deck A speed\"]')?.getAttribute('aria-valuetext')); } await new Promise((r) => setTimeout(r, 25)); } return { longestSilenceMs: Math.round(longest), knob };"; }
deck() { load "$address" 1; sleep 5; press DJ; sleep 4; press Stations > /dev/null; press "$1"; sleep 3; press "Play deck A"; sleep 7; }
link() { js "const i = [...document.querySelectorAll('input')].find((e) => (e.getAttribute('aria-label') || '').startsWith('Search or paste')); if (!i) return 'no field'; i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '$1'); i.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 300)); i.form?.requestSubmit(); return i.value"; }

address=$(tr -d '[:space:]' < site); echo "address: $address"; cp web/watch.js web/start.js

echo "######## Single: a station, a short pause, a long one"
load "$address" 1; sleep 5; press "Lyl Radio"; sleep 2; press Play; sleep 7; echo "plays: $(elements)"
press Pause; sleep 4; echo "paused for 4 s: $(elements)"; press Play; sleep 3; echo "played again: $(elements)"
press Pause; sleep 15; echo "paused for 15 s (hung up?): $(elements)"; picture night-paused; press Play; sleep 6; echo "played again: $(elements)"; echo "words: $(words)"

echo "######## DJ, by itself on the new engine: a station of two tones in place of Lyl"
{ cat web/watch.js; sed "s|@SONG@|$(base64 < audio/song.mp3 | tr -d '\n')|" web/tone-station.js; } > web/start.js
deck "Lyl Radio"; echo "clock without an effect: $(clock), load $(uptime | sed 's/.*averages*: //')"; echo "plain: $(tones)"; echo "connections: $(station)"
press "Pause deck A"; sleep 15; echo "paused for 15 s, connections: $(station)"; press "Play deck A"; sleep 6; echo "played again: $(tones) $(station)"
effect "Pitch Shifter"; turn Pitch End; sleep 1; echo "Pitch right up: $(tones)"; echo "clock with it: $(clock), load $(uptime | sed 's/.*averages*: //'), words $(words)"; picture night-pitch; press "Remove Pitch Shifter"; sleep 1
echo "speed: $(turn 'Deck A speed' PageUp)"; holes 24; echo "speed at the end: $(js 'return document.querySelector("[aria-label=\"Deck A speed\"]")?.getAttribute("aria-valuetext")')"
effect Compressor; echo "before the knob, peak: $(peak)"; turn Makeup End; sleep 2; echo "Makeup right up, peak (0 at most): $(peak)"; picture night-makeup; press "Remove Compressor"; sleep 2; echo "without it: $(peak) $(tones)"

cp web/watch.js web/start.js
song() { # song <name> <link>
  echo "######## $1"; load "$address" 1; sleep 5; press DJ; sleep 4; echo "link: $(link "$2")"; sleep 9; press "Play deck A"; sleep 9; echo "plain: $(bands)"; echo "words: $(words)"
  turn "Deck A filter" Home; sleep 2; echo "low-pass: $(bands)"; js 'const k=document.querySelector("[aria-label=\"Deck A filter\"]"); k?.dispatchEvent(new MouseEvent("dblclick",{bubbles:true})); return k?.getAttribute("aria-valuetext")'; sleep 1; effect Crusher; echo "Crusher: $(bands)"; echo "words: $(words), clock $(clock)"; picture "night-$1"; press "Pause deck A"
}
song SoundCloud "https://soundcloud.com/djjonnyd/2012-with-little-old-school"
song Mixcloud "https://www.mixcloud.com/NTSRadio/temporal-cove-w-carissas-wierd-5th-november-2026/"
song Bandcamp "https://c418.bandcamp.com/track/sweden"

echo "######## Single once more: a trip to the home screen, last because the simulator may lose the app there"
load "$address" 1; sleep 5; press "Lyl Radio"; sleep 2; press Play; sleep 7
press Pause; sleep 15; finger /home > /dev/null; sleep 5; finger /front > /dev/null; sleep 2; press Play; sleep 6; echo "after a pause and a trip to the home screen: $(elements)"
