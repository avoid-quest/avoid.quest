# Does the app load a page, does an AudioContext run, is AudioDecoder there?
load "http://localhost:8770/?isolate=require-corp" 1
echo "support: $(js 'return probe.support()')"
echo "context without a tap: $(js 'return probe.context()')"
js 'probe.onTap = () => { probe.onTap = null; probe.tapped = probe.context(); }; return 1' > /dev/null
press "Tap me"
echo "context after a tap: $(js 'return { taps: probe.taps, context: await Promise.race([probe.tapped, new Promise((r) => setTimeout(() => r("no tap came"), 9000))]) }')"
picture first
