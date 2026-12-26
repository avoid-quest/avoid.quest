# fetch -> AudioDecoder -> worklet -> analyser -> gain 0: five minutes of one station alone, then five of the rest at once
use() { # use <label>: CPU seconds and memory of the page's process and the one that plays
  local i web gpu; i=$(info); web=$(echo "$i" | sed -E 's/.*"webProcess":([0-9]+).*/\1/'); gpu=$(echo "$i" | sed -E 's/.*"gpuProcess":([0-9]+).*/\1/')
  echo "$1 $(date +%s) web $web $(ps -o time=,rss= -p "$web") $(sudo footprint "$web" 2>/dev/null | grep -m1 -oE 'Footprint: [0-9.]+ [KMG]B') gpu $gpu $(ps -o time=,rss= -p "$gpu")"
}
load "http://localhost:8770/?isolate=require-corp" 0
( sleep 15; use early; sleep 270; use late ) & T=400 js "return probe.live('https://icecast.lyl.live/live', 300)" > "$OUT/live-lyl.json"; wait %1 2>/dev/null; sleep 1
echo "alone: $(cat "$OUT/live-lyl.json")"
load "http://localhost:8770/?isolate=require-corp" 0
( sleep 15; use early; sleep 270; use late ) &
T=400 js "return Promise.all(['https://stream.radioalhara.net/ra','https://cashmereradio.out.airtime.pro/cashmereradio_b','https://streams.radiomast.io/nts1','https://stream.radioparadise.com/aac-128','https://stream.radioparadise.com/aac-64','https://ice2.somafm.com/groovesalad-128-aac','https://ice2.somafm.com/groovesalad-32-aac','https://stream-relay-geo.ntslive.net/stream','https://stream.hkcr.live/hkcr'].map((a) => probe.live(a, 300).catch((e) => ({ address: a, error: String(e) }))))" > "$OUT/live-rest.json"
sleep 2; echo "together: $(cat "$OUT/live-rest.json")"
