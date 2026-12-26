// The phone: the page and the finger together. A place in the page becomes a point of the screen, and each tap is held against what the page felt.
import { execFile } from "node:child_process"; import { writeFileSync } from "node:fs"; import { nap, OUT, say } from "./lib.mjs";
export function openPhone({ udid, page, top, app = "safari" }) {
  const finger = async (path, ms = 60000) => { const r = await fetch(`http://127.0.0.1:8766${path}`, { headers: { "X-Lab": "1" }, signal: AbortSignal.timeout(ms) }); return Buffer.from(await r.arrayBuffer()); };
  const ask = async (path, more = {}, ms) => { const t = (await finger(`${path}?${Object.entries(more).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`, ms)).toString(); try { return JSON.parse(t); } catch { return t; } };
  const sim = (...a) => new Promise((r) => execFile("xcrun", ["simctl", ...a], { timeout: 60000 }, (e, o, x) => r(e ? `!! ${e.message} ${x}` : o)));
  // Where the page begins on the screen, for each way the phone is held.
  const origins = { up: { x: 0, y: top }, side: null }; let way = "up"; const missed = [];
  const shot = async (name) => { const file = `${OUT}/${name}.png`; writeFileSync(file, await finger("/shot")); await new Promise((r) => execFile("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "75", "-Z", "1500", file, "--out", `${OUT}/${name}.jpg`], () => execFile("rm", ["-f", file], r))); };
  const felt = () => page.js(`return __lab.taps.filter((t) => t[1] === "pointerdown").at(-1) ?? null`, 4000).catch(() => null);
  const toScreen = async (x, y) => { const v = await page.js("const v = visualViewport, typing = document.activeElement?.matches('input,textarea'); return { x: v.offsetLeft, y: v.offsetTop, s: v.scale, up: typing ? Math.max(0, document.documentElement.clientHeight - innerHeight) : 0 }"); const o = origins[way];
    // Over a keyboard Safari counts a page's points from further down, by as much as innerHeight lost.
    return { x: o.x + (x - v.x) * v.s, y: o.y + v.up + (y - v.y) * v.s, scale: v.s }; };
  const where = async () => { if (way === "side" && !origins.side) { const f = await ask("/frame", { app, type: "web" }); origins.side = f.frame ? { x: f.frame.x, y: f.frame.y } : { x: 0, y: 0 }; say(`   (sideways the page begins at ${JSON.stringify(f)})`); } return origins[way]; };
  /** The keyboard and the bars move the page for a moment: wait until it stands still. */
  const still = () => page.js("const at = () => [visualViewport.offsetTop, visualViewport.height, visualViewport.scale, scrollY, innerHeight, document.body.getBoundingClientRect().top].map(Math.round).join(); let was = at(), same = 0; for (let i = 0; i < 40 && same < 4; i++) { await new Promise((r) => setTimeout(r, 80)); const now = at(); same = now === was ? same + 1 : 0; was = now; } return was", 8000).catch(() => null);
  /** Closes the keyboard by its own button. */
  const shut = async () => { if (await page.js("return !!document.activeElement?.matches('input,textarea')").catch(() => false)) { const r = await ask("/press", { app, label: "Done", type: "button", wait: 1 }); await nap(400); if (r.error) await page.js("document.activeElement?.blur()"); } await still(); };
  /** A tap at a point of the page, and how far off the page felt it. */
  const tapAt = async (x, y, { hold = 0 } = {}) => {
    // Under the keyboard, as a person would: close that first.
    if (await page.js(`const v = visualViewport; return ${y} > v.offsetTop + v.height - 6 && !!document.activeElement?.matches("input,textarea")`)) { const r = await ask("/press", { app, label: "Done", type: "button", wait: 1 }); await nap(400); if (r.error) await page.js("document.activeElement?.blur()"); await still(); }
    await where(); const before = await felt(), p = await toScreen(x, y); await ask(hold ? "/hold" : "/tap", { x: p.x, y: p.y, ...(way === "side" ? { app } : {}), ...(hold ? { s: hold } : {}) }); let now; for (let i = 0; i < 15; i++) { now = await felt(); if (now && now[0] !== before?.[0]) break; await nap(60); }
    if (!now || now[0] === before?.[0]) { missed.push([x, y, "nothing felt"]); return { hit: false }; }
    const dx = now[2] - x, dy = now[3] - y; if (Math.abs(dx) > 4 || Math.abs(dy) > 4) { say(`   (a tap for ${x.toFixed(0)}, ${y.toFixed(0)} was felt ${dx.toFixed(0)}, ${dy.toFixed(0)} off, on ${now[4]})`); if (way === "side") { origins.side.x -= dx; origins.side.y -= dy; } return { hit: false, off: [dx, dy], on: now[4] }; }
    return { hit: true, on: now[4] };
  };
  const FIND = `const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== "hidden" && !e.closest("[inert],[aria-hidden=true]"); };
    const name = (e) => (e.getAttribute("aria-label") || e.innerText || e.getAttribute("placeholder") || "").trim().replace(/\\s+/g, " ");
    const find = (n, i = 0) => { const all = [...document.querySelectorAll("button,a,input,textarea,label,[role=button],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=switch],[role=combobox],[role=slider],[role=tab]")].filter(seen); if (n.startsWith("css:")) return [...document.querySelectorAll(n.slice(4))].filter(seen).at(i); const re = n.startsWith("/") ? new RegExp(n.slice(1, -1), "i") : null; return (re ? all.filter((e) => re.test(name(e))) : all.filter((e) => name(e) === n)).at(i); };`;
  const spot = (n, i = 0, scroll = true) => page.js(`${FIND} const e = find(${JSON.stringify(n)}, ${i}); if (!e) return null; let r = e.getBoundingClientRect(); const v = visualViewport; if (${scroll} && (r.top < v.offsetTop + 4 || (r.top + r.bottom) / 2 > v.offsetTop + v.height - 8)) { e.scrollIntoView({ block: "center" }); await new Promise((r) => setTimeout(r, 350)); }
    for (let k = 0; ; k++) { r = e.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2, t = document.elementFromPoint(x, y); if (t && (e === t || e.contains(t) || t.contains(e) || t.closest("label")?.control === e)) return { x, y, w: r.width, h: r.height, name: name(e).slice(0, 60) }; if (k === 2) e.scrollIntoView({ block: "center" }); if (k > 20) return { x, y, covered: (t?.outerHTML ?? "nothing").slice(0, 120) }; await new Promise((r) => setTimeout(r, 200)); }`);
  /** A real tap in the middle of what has this name ("Play", "/^Play .*film/", "css:…"). */
  const press = async (n, { index = 0, wait = 6000, hold = 0, quiet = false } = {}) => {
    for (let round = 0; round < 3; round++) {
      let s; for (const end = Date.now() + wait; Date.now() < end; await nap(200)) { s = await spot(n, index).catch(() => null); if (s) break; }
      if (!s || s.covered) { if (!quiet) say(`   !! not pressed: ${n} ${s ? `is covered by ${s.covered}` : "isn't there"}`); return false; }
      await still(); s = (await spot(n, index).catch(() => null)) ?? s; const t = await tapAt(s.x, s.y, { hold }); if (t.hit) return s; if (!t.off) say(`   !! ${n}: the page felt no tap`); await shut();
    }
    return false;
  };
  const there = (n) => page.js(`${FIND} const e = find(${JSON.stringify(n)}); return e ? name(e) || true : false`).catch(() => false);
  return { app, finger, ask, sim, shot, tapAt, press, spot, there, missed, felt, still, shut, origins,
    turn: async (to) => { await ask("/turn", { to }); way = to === "up" ? "up" : "side"; await nap(1500); },
    open: async (url) => { if (app === "safari") return sim("openurl", udid, url); await ask("/launch", { app }); await nap(2500); return (await fetch("http://127.0.0.1:8765/load?tap=1", { method: "POST", headers: { "X-Lab": "1" }, body: url })).text(); },
    type: (text) => ask("/type", { app, text }),
    home: () => ask("/home"), front: () => ask("/front", { app }), lock: () => ask("/lock"),
    texts: () => page.js(`return document.body.innerText.replace(/\\n+/g, " | ").slice(0, 700)`),
    toasts: () => page.js(`return [...document.querySelectorAll("[data-sonner-toast]")].map((e) => e.innerText.replace(/\\n+/g, " | "))`).catch(() => []),
  };
}
