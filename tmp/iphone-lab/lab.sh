# Functions for the shell: the app's bridge is on 8765, the finger's on 8766.
app() { curl -sS -m "${T:-120}" -H 'X-Lab: 1' "$@"; }
load() { app --data-binary "$1" "http://127.0.0.1:8765/load?tap=${2:-1}"; echo; ready; }           # load <address> [media needs a tap: 1|0]
js() { app --data-binary "$1" "http://127.0.0.1:8765/eval?gesture=0"; echo; }                       # js <an async function's body>
finger() { app "http://127.0.0.1:8766$1"; }                                                          # finger /tap?x=…&y=… | /home | /front
picture() { finger /shot > "$OUT/$1.png"; app -o "$OUT/$1-page.png" http://127.0.0.1:8765/shot; }    # picture <name>: the whole screen, and the page
log() { app "http://127.0.0.1:8765/log"; echo; }
info() { app "http://127.0.0.1:8765/info"; echo; }
ready() { for _ in $(seq 100); do T=5 js 'return location.protocol.startsWith("http") && document.readyState === "complete" && (location.port !== "8770" || !!window.probe)' 2>/dev/null | grep -q true && return 0; sleep 0.2; done; echo "the page isn't ready"; return 1; }
# press <visible name, or js:<expression>>: a real tap in its middle
press() {
  local find at origin; case "$1" in js:*) find="${1#js:}";; *) find="find('$1')";; esac
  at=$(js "const seen=(e)=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0}; const name=(e)=>(e.getAttribute('aria-label')||e.textContent||'').trim();
    const find=(n)=>{const all=[...document.querySelectorAll('button,[role=tab],[role=menuitem],[role=option],[role=switch],[role=gridcell],a,input,h3')].filter(seen);return all.find(e=>name(e)===n)||all.find(e=>name(e).startsWith(n))};
    const e=$find; if(!e) return 'none'; e.scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,250)); 
    for(let i=0;;i++){ const r=e.getBoundingClientRect(), x=Math.round(r.x+r.width/2), y=Math.round(r.y+r.height/2), top=document.elementFromPoint(x,y);
      if(e===top||e.contains(top)||top?.contains(e)) return x+' '+y; if(i>60) return 'covered'; await new Promise(r=>setTimeout(r,250)); }" | sed -E 's/^\{"ok":"(.*)"\}$/\1/')
  # A message on top of it goes away by itself, so it waited up to 15 s for that.
  case "$at" in [0-9]*) ;; *) echo "NOT PRESSED ($at): $1"; return 1;; esac
  origin=$(info | sed -E 's/.*"origin":\[([0-9.]+),([0-9.]+)\].*/\1 \2/')
  set -- $at $origin; finger "/tap?x=$(echo "$1+$3" | bc)&y=$(echo "$2+$4" | bc)" >/dev/null; echo "tapped $1 $2 (+$4)"
}
