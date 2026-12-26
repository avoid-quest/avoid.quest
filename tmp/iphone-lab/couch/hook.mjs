// Loaded before Couch's Core (node --import): a door for the lab in Core's own server, so that it has the page's origin.
//   /__lab/lab.js   what the page runs    /__lab/next, /__lab/answer   the page asks for work and answers
//   /__lab/eval?page=<n|last>  (from this machine only)  an async function's body, run in that page    /__lab/pages   who is there
import http from "node:http";
import https from "node:https";
import { createReadStream, readFileSync, statSync } from "node:fs";
const script = () => readFileSync(new URL("./lab.js", import.meta.url));
const pages = new Map(), waiting = new Map();
let count = 0, order = 0;
const read = async (q) => { const parts = []; for await (const p of q) parts.push(p); return Buffer.concat(parts).toString(); };
const say = (a, value, status = 200) => { a.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); a.end(value === undefined ? "" : JSON.stringify(value)); };
const hand = (page) => { if (page.ask && page.work.length) { const a = page.ask; page.ask = null; say(a, page.work.shift()); } };
async function serve(q, a) {
  const url = new URL(q.url, "http://x"), what = url.pathname.slice(7), id = url.searchParams.get("page");
  if (what === "lab.js") { a.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" }); return a.end(script()); }
  // The lab's own files from the page's origin, for elements that Couch has nothing to do with.
  if (/^media\/[\w-]+\.\w+$/.test(what)) { const file = `${process.env.MEDIA}/${what.slice(6)}`, { size } = statSync(file), r = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ""), from = r ? Number(r[1]) : 0, to = r?.[2] ? Math.min(Number(r[2]), size - 1) : size - 1; a.writeHead(r ? 206 : 200, { "accept-ranges": "bytes", "content-type": { mp3: "audio/mpeg", mp4: "video/mp4", m4a: "audio/mp4" }[file.split(".").at(-1)], "content-length": to - from + 1, ...(r ? { "content-range": `bytes ${from}-${to}/${size}` } : {}) }); return createReadStream(file, { start: from, end: to }).pipe(a); }
  if (what === "next") {
    const info = JSON.parse((await read(q)) || "{}");
    const page = pages.get(id) ?? { id, n: ++order, work: [], ask: null }; pages.set(id, page); Object.assign(page, info, { seen: Date.now(), agent: q.headers["user-agent"] });
    if (page.ask) say(page.ask, undefined, 204);
    page.ask = a; const end = setTimeout(() => { if (page.ask === a) { page.ask = null; say(a, undefined, 204); } }, 15000);
    a.on("close", () => { clearTimeout(end); if (page.ask === a) page.ask = null; });
    return hand(page);
  }
  if (what === "answer") { const { n, result } = JSON.parse(await read(q)); waiting.get(n)?.(result); waiting.delete(n); return say(a, 1); }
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
for (const { Server } of [http, https]) {
  const emit = Server.prototype.emit;
  Server.prototype.emit = function (name, q, a, ...rest) {
    if (name === "request" && q.url?.startsWith("/__lab/")) { serve(q, a).catch((e) => { try { say(a, { error: String(e) }, 500); } catch { /* gone */ } }); return true; }
    return emit.call(this, name, q, a, ...rest);
  };
}
