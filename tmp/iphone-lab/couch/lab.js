// Runs in the page before Couch. It only listens: which media elements there are, what refused to play, where taps land.
(() => {
  const lab = { id: Math.random().toString(36).slice(2, 10), elements: new Set(), events: [], taps: [], contexts: [], errors: [] };
  Object.defineProperty(window, "__lab", { value: lab });
  const at = () => Math.round(performance.now());
  const note = (kind, text) => { lab.events.push([at(), kind, String(text ?? "").slice(0, 160)]); if (lab.events.length > 600) lab.events.shift(); };
  lab.note = note;
  const name = (e) => `${e.localName}${lab.numbers.get(e) ?? ""}`;
  lab.numbers = new WeakMap(); let n = 0;
  const know = (e) => { if (lab.elements.has(e)) return; lab.elements.add(e); lab.numbers.set(e, ++n); for (const type of ["loadstart", "loadedmetadata", "canplay", "seeking", "seeked", "playing", "pause", "waiting", "ended", "error", "stalled", "volumechange", "webkitbeginfullscreen", "webkitendfullscreen"]) e.addEventListener(type, () => note(type, `${name(e)} ${e.currentTime.toFixed(2)}/${Number(e.duration).toFixed(1)}${type === "volumechange" ? ` muted=${e.muted} volume=${e.volume}` : ""}${type === "error" ? ` ${e.error?.code} ${e.error?.message}` : ""}`)); e.addEventListener("error", () => lab.last(`element error ${e.error?.code} "${e.error?.message}" ready=${e.readyState} network=${e.networkState} going="${window.navigation?.transition ? "transition" : ""}" visible=${document.visibilityState}`)); };
  const load = HTMLMediaElement.prototype.load, play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.load = function () { know(this); return load.call(this); };
  HTMLMediaElement.prototype.play = function () { know(this); note("play()", `${name(this)}${this.muted ? " muted" : ""} active=${navigator.userActivation?.isActive}`); const done = play.call(this); done?.then?.(() => note("played", name(this)), (e) => note("refused", `${name(this)}${this.muted ? " muted" : ""} ${e.name}`)); return done; };
  for (const A of ["AudioContext"]) { const Real = window[A]; if (Real) window[A] = new Proxy(Real, { construct(t, args, self) { const c = Reflect.construct(t, args, self); lab.contexts.push(c); note("context", c.state); c.addEventListener("statechange", () => note("context", c.state)); return c; } }); }
  for (const type of ["pointerdown", "pointerup", "pointercancel", "touchend", "touchcancel", "click"]) addEventListener(type, (e) => { const p = e.changedTouches?.[0] ?? e; lab.taps.push([at(), type, Math.round(p.clientX), Math.round(p.clientY), (e.target?.closest?.("button,a,input,[role]")?.getAttribute?.("aria-label") || e.target?.closest?.("button,a,input,[role]")?.textContent || e.target?.localName || "").trim().slice(0, 60)]); if (lab.taps.length > 60) lab.taps.shift(); }, { capture: true, passive: true });
  addEventListener("error", (e) => lab.errors.push(`${e.message} ${(e.filename ?? "").split("/").at(-1)}:${e.lineno}`)); addEventListener("unhandledrejection", (e) => lab.errors.push(`rejected: ${e.reason?.message ?? e.reason}`));
  const error = console.error.bind(console); console.error = (...a) => { lab.errors.push(`console: ${a.map(String).join(" ").slice(0, 300)}`); error(...a); };
  // What happens as the page goes: nobody can ask it afterwards.
  const last = (text) => { try { fetch("/__lab/note", { method: "POST", keepalive: true, body: `${lab.id} ${at()} ${text}` }).catch(() => {}); } catch { /* gone */ } }; let going = "";
  window.navigation?.addEventListener?.("navigate", (e) => { going = `navigate ${e.navigationType}`; if (!e.canIntercept || e.navigationType === "reload") last(going); }); addEventListener("beforeunload", () => last("beforeunload")); addEventListener("pagehide", () => last("pagehide"));
  addEventListener("error", (e) => { const m = e.target; if (m instanceof HTMLMediaElement) last(`media error ${m.error?.code} "${m.error?.message}" ready=${m.readyState} network=${m.networkState} going="${going}" visible=${document.visibilityState}`); }, true); lab.last = last;
  document.addEventListener("visibilitychange", () => note("page", document.visibilityState)); addEventListener("pagehide", () => note("page", "hide")); addEventListener("pageshow", () => note("page", "show"));
  /** What sounds: an element that plays unmuted, and whether its time moves. */
  lab.sounding = async (ms = 700) => {
    const all = [...lab.elements, ...document.querySelectorAll("video,audio")].filter((e, i, l) => l.indexOf(e) === i), before = all.map((e) => e.currentTime); await new Promise((r) => setTimeout(r, ms));
    return all.map((e, i) => ({ e: name(e), src: (e.currentSrc || "").split("/").at(-1).slice(0, 60), paused: e.paused, muted: e.muted, volume: e.volume, moved: Math.round((e.currentTime - before[i]) * 100) / 100, time: Math.round(e.currentTime * 10) / 10, ready: e.readyState, size: e.videoWidth ? `${e.videoWidth}x${e.videoHeight}` : undefined, shown: e.getBoundingClientRect().width > 2 || undefined, error: e.error?.message })).filter((x) => x.src || !x.paused);
  };
  // Work for the page. One question at a time waits at Core; answers may overlap.
  const send = (path, body) => fetch(`/__lab/${path}`, { method: "POST", body: JSON.stringify(body) });
  (async () => {
    for (;;) try {
      const r = await send(`next?page=${lab.id}`, { url: location.pathname + location.search, visible: document.visibilityState, standalone: !!navigator.standalone });
      if (r.status !== 200) continue;
      const { n, body } = await r.json();
      (async () => { try { const f = new Function(`return (async () => { ${body}\n })()`); return { ok: (await f()) ?? null }; } catch (e) { return { error: String(e), stack: String(e?.stack ?? "").slice(0, 300) }; } })().then((result) => send("answer", { n, result })).catch(() => {});
    } catch { await new Promise((r) => setTimeout(r, 400)); }
  })();
})();
