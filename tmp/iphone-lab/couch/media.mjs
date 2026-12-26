// media.mjs <folder> <port>: serves the lab's media on 127.0.0.1: files, a station without an end, live television, and a slow line (/slow/<bytes per second>/<file>).
import http from "node:http"; import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
const [folder, port] = process.argv.slice(2), TYPES = { m3u8: "application/vnd.apple.mpegurl", m4a: "audio/mp4", mp3: "audio/mpeg", mp4: "video/mp4", ts: "video/mp2t", vtt: "text/vtt", png: "image/png" }, started = Date.now();
http.createServer(async (q, a) => {
  const url = new URL(q.url, "http://x"); let path = decodeURIComponent(url.pathname); const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "cache-control": "no-store" };
  console.log(new Date().toISOString().slice(11, 23), q.method, q.url, q.headers.range ?? "", (q.headers["user-agent"] ?? "").slice(0, 60));
  if (q.method === "OPTIONS") return a.writeHead(204, cors).end();
  const slow = /^\/slow\/(\d+)(\/.*)$/.exec(path); if (slow) path = slow[2];
  if (path === "/station.mp3") {
    const bytes = readFileSync(`${folder}/station.mp3`); a.writeHead(200, { ...cors, "content-type": "audio/mpeg", "icy-name": "Lab FM" }); if (q.method === "HEAD") return a.end(); let i = 0;
    // By the clock: a busy machine's timers come late, and the station would run dry.
    const began = Date.now(); let sent = 0; const push = () => { for (const due = 64000 + (Date.now() - began) * 16; sent < due; ) { const part = bytes.subarray(i, i + Math.min(4096, due - sent)); a.write(part); sent += part.length; i = (i + part.length) % bytes.length; } }; push(); const t = setInterval(push, 100); return a.on("close", () => clearInterval(t));
  }
  const at = `http://${q.headers.host}`;
  if (path === "/music.html") return a.writeHead(200, { ...cors, "content-type": "text/html" }).end("<audio autoplay loop controls src=/long.mp3></audio>");
  if (path === "/radio.m3u") return a.writeHead(200, { ...cors, "content-type": "audio/x-mpegurl" }).end(`#EXTM3U\n#EXTINF:-1,Lab FM\n${at}/station.mp3\n`);
  if (path === "/tv.m3u") return a.writeHead(200, { ...cors, "content-type": "audio/x-mpegurl" }).end(`#EXTM3U\n#EXTINF:-1 tvg-id="lab",Lab TV\n${at}/tv/live.m3u8\n`);
  if (path === "/tv/live.m3u8") {
    // A window that slides over the film's pieces, one more every 4 s, for ever.
    const all = readFileSync(`${folder}/hls/f.m3u8`, "utf8").split("\n").filter((l) => l.endsWith(".ts")), first = Math.floor((Date.now() - started) / 4000), lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-TARGETDURATION:4", `#EXT-X-MEDIA-SEQUENCE:${first}`, `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.floor(first / all.length)}`];
    for (let i = first; i < first + 6; i++) { if (i % all.length === 0 && i !== first) lines.push("#EXT-X-DISCONTINUITY"); lines.push("#EXTINF:4,", `/hls/${all[i % all.length]}`); }
    return a.writeHead(200, { ...cors, "content-type": TYPES.m3u8 }).end(`${lines.join("\n")}\n`);
  }
  const file = `${folder}${path}`; if (path.includes("..") || !existsSync(file) || statSync(file).isDirectory()) return a.writeHead(404, cors).end();
  const { size } = statSync(file), range = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ""), from = range ? Number(range[1]) : 0, to = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  a.writeHead(range ? 206 : 200, { ...cors, "accept-ranges": "bytes", "content-type": TYPES[file.split(".").at(-1)] ?? "application/octet-stream", "content-length": to - from + 1, ...(range ? { "content-range": `bytes ${from}-${to}/${size}` } : {}) }); if (q.method === "HEAD") return a.end();
  if (!slow) return createReadStream(file, { start: from, end: to }).on("error", () => a.destroy()).pipe(a);
  const bytes = readFileSync(file).subarray(from, to + 1), part = Math.round(Number(slow[1]) / 20); for (let i = 0; i < bytes.length && !a.destroyed; i += part) { a.write(bytes.subarray(i, i + part)); await new Promise((r) => setTimeout(r, 50)); } a.end();
}).listen(Number(port), "127.0.0.1", () => console.log("media ready"));
