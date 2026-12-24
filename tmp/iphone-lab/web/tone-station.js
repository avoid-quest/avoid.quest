// Runs before a page's own scripts: one station's address gives a stream made here, two steady tones (110 Hz and 5 kHz),
// as a live station sends them: three seconds at once, then as it goes, without a length and without an end.
(() => {
  const STATION = /^https:\/\/icecast\.lyl\.live\/live/, SONG = "@SONG@", SPEED = 8000;
  const song = Uint8Array.from(atob(SONG), (c) => c.charCodeAt(0)), real = window.fetch;
  window.__toneStation = { asked: 0, given: 0, open: 0 };
  window.fetch = function (input, init) {
    if (!STATION.test(String(input?.url ?? input))) return real.call(this, input, init);
    __toneStation.asked++; __toneStation.open++;
    const signal = init?.signal ?? input?.signal, began = performance.now(); let at = 0, timer;
    const over = () => { if (timer === undefined) return; clearInterval(timer); timer = undefined; __toneStation.open--; };
    const body = new ReadableStream({
      start(controller) {
        const give = () => { const due = Math.floor(SPEED * (3 + (performance.now() - began) / 1000)); while (at < due) { const from = at % song.length, piece = song.slice(from, Math.min(song.length, from + Math.min(due - at, 4096))); controller.enqueue(piece); at += piece.length; __toneStation.given += piece.length; } };
        timer = setInterval(give, 100); give();
        signal?.addEventListener("abort", () => { over(); try { controller.error(new DOMException("Aborted", "AbortError")); } catch { /* It is closed. */ } }, { once: true });
      },
      cancel: over,
    });
    return Promise.resolve(new Response(body, { headers: { "content-type": "audio/mpeg" } }));
  };
})();
