# https://radio.avoid.quest as a listener has it in an in-app browser: DJ mode, a station, then an MP3 of one's own; what do effects do?
file() { app --data-binary @- "http://127.0.0.1:8765/eval?gesture=0"; echo; }
report() { cat web/meter.js web/report.js | file; }
tones() { file < web/tones.js; }
turn() { { cat web/turn.js; echo "return await turn('$1','$2');"; } | file; }
effect() { press "Add effect" >/dev/null; sleep 2; press "js:[...document.querySelectorAll('[role=gridcell]')].find(e=>e.textContent.startsWith('$1'))"; sleep 3; press "$1 enabled"; sleep 1; }
seen() { js 'return { switches: [...document.querySelectorAll("[role=switch]")].map((e) => e.getAttribute("aria-label") + "=" + e.getAttribute("aria-checked")).filter((t) => /enabled/.test(t)), said: [...document.querySelectorAll("*")].filter((e) => !e.children.length && /Safari|can.t|cannot|unavailable|not supported|failed|error/i.test(e.textContent) && !/SCRIPT|STYLE/.test(e.tagName)).map((e) => e.textContent.trim().slice(0, 240)).slice(0, 6) }'; }
site=${SITE:-https://radio.avoid.quest/}
for engine in ${ENGINES:-default kit}; do
  echo "######## engine: $engine"; [ "$engine" = default ] && address="$site?engine=radio" || address="$site?engine=$engine"
  load "$address" 1; sleep 4; press Mute; press DJ; sleep 4
  for station in "Lyl Radio" "Cashmere Radio"; do
    echo "---- station: $station"; press Stations >/dev/null; press "$station" || continue; sleep 3; press "Play deck A"; sleep 7
    echo "report: $(report)"; echo "seen: $(seen)"; picture "$engine-${station%% *}-plays"
    if [ "$station" = "Lyl Radio" ]; then
      press Effects; sleep 1; effect "Pitch Shifter"; turn Pitch End; turn "Deck A filter" Home; sleep 2
      echo "with effects: $(report)"; echo "seen: $(seen)"; picture "$engine-${station%% *}-effects"
      turn "Deck A filter" End > /dev/null; js 'const k=[...document.querySelectorAll("[role=slider]")].find(e=>e.getAttribute("aria-label")==="Deck A filter"); k.dispatchEvent(new MouseEvent("dblclick",{bubbles:true})); await new Promise(r=>setTimeout(r,300)); return k.getAttribute("aria-valuetext")'
      press "Remove Pitch Shifter"
    fi
    press Eject; sleep 2
  done
  echo "---- an MP3 of one's own (110 Hz and 5 kHz)"
  press "Other sources"; sleep 1; press "Audio file"; sleep 1.5
  { echo "const b=atob('$(base64 < audio/song.mp3 | tr -d '\n')');"; echo 'const u=Uint8Array.from(b,c=>c.charCodeAt(0)); const d=new DataTransfer(); d.items.add(new File([u],"Two tones.mp3",{type:"audio/mpeg"})); const i=document.querySelector("input[type=file]"); if(!i) return "no input"; i.files=d.files; i.dispatchEvent(new Event("change",{bubbles:true})); return "given"'; } | file
  sleep 3; press Repeat; press "Play deck A"; sleep 2; echo "report: $(report)"; echo "dry: $(tones)"; picture "$engine-song"
  turn "Deck A filter" Home; echo "low-pass: $(tones)"
  js 'const k=[...document.querySelectorAll("[role=slider]")].find(e=>e.getAttribute("aria-label")==="Deck A filter"); k.dispatchEvent(new MouseEvent("dblclick",{bubbles:true})); await new Promise(r=>setTimeout(r,300)); return k.getAttribute("aria-valuetext")'
  js 'return [...document.querySelectorAll("button")].some(e=>e.textContent.trim()==="Add effect")' | grep -q true || press Effects; sleep 1
  effect "Pitch Shifter"; turn Pitch End; for i in 1 2 3; do sleep 2; echo "pitch +24 st, reading $i: $(tones)"; done; picture "$engine-song-pitch"
  press "Remove Pitch Shifter"; sleep 1; effect Crusher; for i in 1 2 3; do sleep 2; echo "crusher, reading $i: $(tones)"; done; echo "seen: $(seen)"; picture "$engine-song-crusher"
  press "Remove Crusher"; sleep 1; effect Compressor; sleep 2; echo "compressor: $(tones)"; echo "report: $(report)"
  echo "loaded: $(js 'return performance.getEntriesByType("resource").map((r) => r.name).filter((n) => /wasm|dsp|processor|worklet/i.test(n))')"
  press "Pause deck A"; press Eject
done
echo "######## Single mode, for comparison"
load "$site" 1; sleep 4; press "Lyl Radio"; sleep 1; press Play; for i in 1 2; do sleep 5; echo "report $i: $(js 'return __lab.report(3000)')"; done; picture single
