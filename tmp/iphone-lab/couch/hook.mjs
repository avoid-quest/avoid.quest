// Loaded before Couch's Core (node --import): a door for the lab in Core's own server, so that it has the page's origin.
//   /__lab/lab.js   what the page runs    /__lab/next, /__lab/answer   the page asks for work and answers
//   /__lab/eval?page=<n|last>  (from this machine only)  an async function's body, run in that page    /__lab/pages   who is there
import http from "node:http";
import https from "node:https";
import { createReadStream, readFileSync, statSync } from "node:fs";
const script = () => readFileSync(new URL("./lab.js", import.meta.url));
const pages = new Map(), waiting = new Map(), notes = [];
let count = 0, order = 0;
const read = async (q) => { const parts = []; for await (const p of q) parts.push(p); return Buffer.concat(parts).toString(); };
const say = (a, value, status = 200) => { a.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); a.end(value === undefined ? "" : JSON.stringify(value)); };
const hand = (page) => { if (page.ask && page.work.length) { const a = page.ask; page.ask = null; say(a, page.work.shift()); } };
async function serve(q, a) {
  const url = new URL(q.url, "http://x"), what = url.pathname.slice(7), id = url.searchParams.get("page");
  if (what === "lab.js") { a.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" }); return a.end(script()); }
  // The lab's own files from the page's origin, for elements that Couch has nothing to do with.
  if (/^media\/[\w-]+\.\w+$/.test(what)) { const file = `${process.env.MEDIA}/${what.slice(6)}`, { size } = statSync(file), r = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ""), from = r ? Number(r[1]) : 0, to = r?.[2] ? Math.min(Number(r[2]), size - 1) : size - 1; a.writeHead(r ? 206 : 200, { "accept-ranges": "bytes", "content-type": { mp3: "audio/mpeg", mp4: "video/mp4", m4a: "audio/mp4" }[file.split(".").at(-1)], "content-length": to - from + 1, ...(r ? { "content-range": `bytes ${from}-${to}/${size}` } : {}) }); return createReadStream(file, { start: from, end: to }).pipe(a); }
  if (what === "station") { const bytes = readFileSync(`${process.env.MEDIA}/station.mp3`); let i = 0; a.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "no-store" }); const began = Date.now(); let sent = 0; const push = () => { for (const due = 64000 + (Date.now() - began) * 16; sent < due; ) { const part = bytes.subarray(i, i + Math.min(4096, due - sent)); a.write(part); sent += part.length; i = (i + part.length) % bytes.length; } }; push(); const t = setInterval(push, 100); return a.on("close", () => clearInterval(t)); }
  if (what === "next") {
    const info = JSON.parse((await read(q)) || "{}");
    const page = pages.get(id) ?? { id, n: ++order, work: [], ask: null }; pages.set(id, page); Object.assign(page, info, { seen: Date.now(), agent: q.headers["user-agent"] });
    if (page.ask) say(page.ask, undefined, 204);
    page.ask = a; const end = setTimeout(() => { if (page.ask === a) { page.ask = null; say(a, undefined, 204); } }, 15000);
    a.on("close", () => { clearTimeout(end); if (page.ask === a) page.ask = null; });
    return hand(page);
  }
  if (what === "answer") { const { n, result } = JSON.parse(await read(q)); waiting.get(n)?.(result); waiting.delete(n); return say(a, 1); }
  if (what === "note") { notes.push(await read(q)); return say(a, 1); }
  if (what === "notes") return say(a, notes.splice(0));
  if (what === "open") return say(a, [...open.values()].map((o) => ({ ...o, ago: Date.now() - o.at })));
  if (what === "asked") return say(a, asked.filter((o) => o.at >= Number(url.searchParams.get("since") ?? 0)));
  if (what === "pages") return say(a, [...pages.values()].map(({ id, n, seen, url, visible, agent, standalone, ask }) => ({ id, n, url, visible, standalone, asks: !!ask, ago: Date.now() - seen, agent })));
  if (what === "eval") {
    const body = await read(q), ms = Number(url.searchParams.get("ms") ?? 20000), all = [...pages.values()];
    const mine = all.filter((p) => !/HeadlessChrome|Macintosh/.test(p.agent)), page = id === "last" ? mine.filter((p) => p.ask || Date.now() - p.seen < 3000).at(-1) ?? mine.at(-1) : pages.get(id);
    if (!page) return say(a, { error: "no page" });
    const n = ++count, late = setTimeout(() => { waiting.delete(n); page.work = page.work.filter((w) => w.n !== n); say(a, { error: "no answer", page: page.id }); }, ms);
    waiting.set(n, (result) => { clearTimeout(late); say(a, { ...result, page: page.id }); });
    page.work.push({ n, body }); return hand(page);
  }
  say(a, { error: "no such thing" }, 404);
}
// Every request on its way: which ones hold the phone's connections while the next item waits.
const open = new Map(), asked = []; let nth = 0;
const watch = (q, a) => { const n = ++nth, one = { n, url: q.url.replace(/token=[^&]+/, "").slice(0, 90), range: q.headers.range, at: Date.now(), port: q.socket.remotePort, phone: /iPhone|Android/.test(q.headers["user-agent"] ?? "") || q.url.startsWith("/api/relay") }; open.set(n, one); asked.push(one); if (asked.length > 3000) asked.shift(); const write = a.write; a.write = function (part, ...rest) { one.bytes = (one.bytes ?? 0) + (part?.length ?? 0); return write.call(this, part, ...rest); }; a.once("close", () => { open.delete(n); one.ended = Date.now(); }); };
for (const { Server } of [http, https]) {
  const emit = Server.prototype.emit;
  Server.prototype.emit = function (name, q, a, ...rest) {
    if (name === "request" && q.url?.startsWith("/__lab/")) { serve(q, a).catch((e) => { try { say(a, { error: String(e) }, 500); } catch { /* gone */ } }); return true; }
    if (name === "request") watch(q, a);
    return emit.call(this, name, q, a, ...rest);
  };
}
