# The address in the file `site`, on the new player: DJ mode, live stations on deck A, effects on and off, measured, with pictures.
file() { app --data-binary @- "http://127.0.0.1:8765/eval?gesture=0"; echo; }
report() { cat web/meter.js web/report.js | file; }
tones() { file < web/tones.js; }
bands() { file < web/bands.js; }
turn() { { cat web/turn.js; echo "return await turn('$1','$2');"; } | file; }
off() { js 'const k=[...document.querySelectorAll("[role=slider]")].find(e=>e.getAttribute("aria-label")==="Deck A filter"); k?.dispatchEvent(new MouseEvent("dblclick",{bubbles:true})); await new Promise(r=>setTimeout(r,500)); return "filter "+k?.getAttribute("aria-valuetext")'; }
effect() { js 'return [...document.querySelectorAll("button")].some(e=>e.textContent.trim()==="Add effect")' | grep -q true || { press Effects; sleep 1; }; press "Add effect"; sleep 2; press "js:[...document.querySelectorAll('[role=gridcell]')].find(e=>e.textContent.startsWith('$1'))"; sleep 3; press "$1 enabled"; sleep 1; }
said() { js 'return { switches: [...document.querySelectorAll("[role=switch]")].map((e) => e.getAttribute("aria-label") + "=" + e.getAttribute("aria-checked")).filter((t) => /enabled/.test(t)), said: [...new Set([...document.querySelectorAll("*")].filter((e) => !e.children.length && !/SCRIPT|STYLE/.test(e.tagName) && /Safari|can.t|cannot|unavailable|not supported|failed|error|nobody hears/i.test(e.textContent)).map((e) => e.textContent.trim().slice(0, 240)))].slice(0, 6), tone: window.__toneStation }'; }
open_deck() { load "$address" 1; sleep 5; press Mute; press DJ; sleep 4; press Stations > /dev/null; press "$1"; sleep 3; press "Play deck A"; sleep 7; }

address=$(tr -d '[:space:]' < site); case "$address" in *engine=*) ;; *\?*) address="$address&engine=kit";; *) address="$address?engine=kit";; esac
echo "address: $address"

echo "######## a station of two tones, 110 Hz and 5 kHz, in place of Lyl"
{ cat web/watch.js; sed "s|@SONG@|$(base64 < audio/song.mp3 | tr -d '\n')|" web/tone-station.js; } > web/start.js
open_deck "Lyl Radio"
echo "report: $(report)"; echo "plain: $(tones)"; echo "said: $(said)"; picture preview-tones
turn "Deck A filter" Home; echo "low-pass (5 kHz has to go): $(tones)"; picture preview-low-pass; off; echo "filter off: $(tones)"
effect "Pitch Shifter"; turn Pitch End; sleep 1; for i in 1 2; do echo "Pitch +24 st (110 has to be 440): $(tones)"; sleep 1; done; picture preview-pitch; press "Pitch Shifter enabled"; sleep 1; echo "Pitch off: $(tones)"; press "Remove Pitch Shifter"; sleep 1
effect Crusher; for i in 1 2; do echo "Crusher (many tones): $(tones)"; sleep 1; done; echo "said: $(said)"; picture preview-crusher; press "Crusher enabled"; sleep 1; echo "Crusher off: $(tones)"
echo "report: $(report)"
finger /home; echo; sleep 20; finger /front; echo; sleep 2; echo "20 s in the background, just back: $(report)"; sleep 5; echo "5 s later: $(tones)"

cp web/watch.js web/start.js
for station in "NTS Radio | Channel 1" "Cashmere Radio" "HKCR"; do
  echo "######## $station, as it is"; open_deck "$station"
  echo "report: $(report)"; echo "plain: $(bands)"; name=$(echo "$station" | tr -cd 'A-Za-z0-9')
  turn "Deck A filter" Home; sleep 1; echo "low-pass: $(bands)"; off; sleep 1; echo "filter off: $(bands)"
  effect Crusher; echo "Crusher: $(bands)"; echo "said: $(said)"; picture "preview-$name"; press "Crusher enabled"; sleep 1; echo "Crusher off: $(bands)"
done
