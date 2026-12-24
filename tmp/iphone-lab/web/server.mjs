// The lab's own pages and test sounds, on 127.0.0.1 alone.
//   /                    probe.html            ?isolate=require-corp | credentialless | none
//   /audio/<file>        a file                ?rate=<bytes per second> drips it in small pieces
//   /live/<file>         the file as a live station: endless, at its own speed, with no length (Icecast's way)
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
const here = new URL(".", import.meta.url).pathname;
const audio = join(here, "..", "audio");
const types = { ".html": "text/html", ".js": "text/javascript", ".mp3": "audio/mpeg", ".aac": "audio/aac", ".opus": "audio/ogg", ".wav": "audio/wav", ".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t" };
// Bytes per second of each live file.
const speeds = { "quiet.mp3": 16000, "two-tones.aac": 16500, "two-tones.mp3": 16000, "sine-44100.mp3": 16000, "sine-48000.mp3": 16000 };
createServer((request, response) => {
  const url = new URL(request.url, "http://x");
  const isolate = url.searchParams.get("isolate") ?? "none";
  const headers = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "cross-origin" };
  if (isolate !== "none") Object.assign(headers, { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": isolate });
  const path = normalize(url.pathname);
  const [, first, ...rest] = path.split("/");
  const inAudio = first === "audio" || first === "live";
  const file = inAudio ? join(audio, ...rest) : join(here, path === "/" ? "probe.html" : path);
  if (!existsSync(file) || !statSync(file).isFile()) return response.writeHead(404, headers).end();
  headers["Content-Type"] = types[extname(file)] ?? "application/octet-stream";
  const bytes = readFileSync(file);
  if (first === "live") {
    // ?length=<n> claims a length, ?range=1 answers a range as Range asks: what does WebKit take for a file?
    const length = Number(url.searchParams.get("length"));
    const asked = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
    console.log(url.pathname + url.search, "range:", request.headers.range ?? "-", request.headers["user-agent"]?.slice(0, 30));
    if (length) headers["Content-Length"] = length;
    if (url.searchParams.get("range") && asked) {
      const from = Number(asked[1]), to = asked[2] ? Number(asked[2]) : length - 1;
      headers["Accept-Ranges"] = "bytes";
      headers["Content-Range"] = `bytes ${from}-${to}/${length}`;
      headers["Content-Length"] = to - from + 1;
      if (to - from < 65536) { response.writeHead(206, headers); return response.end(bytes.subarray(from, to + 1)); }
      response.writeHead(206, headers);
    } else
    response.writeHead(200, headers);
    const speed = speeds[rest.join("/")] ?? 16000;
    let at = 0;
    // Two seconds at once as a station does, then as it goes.
    const started = performance.now();
    const timer = setInterval(() => {
      const due = Math.floor(speed * (2 + (performance.now() - started) / 1000));
      while (at < due) {
        const from = at % bytes.length;
        const piece = bytes.subarray(from, Math.min(bytes.length, from + Math.min(due - at, 4096)));
        response.write(piece);
        at += piece.length;
      }
    }, 100);
    response.on("close", () => clearInterval(timer));
    return;
  }
  const rate = Number(url.searchParams.get("rate"));
  if (rate) {
    response.writeHead(200, headers);
    let at = 0;
    const timer = setInterval(() => {
      const piece = bytes.subarray(at, (at += Math.ceil(rate / 20)));
      if (piece.length) response.write(piece);
      else { clearInterval(timer); response.end(); }
    }, 50);
    response.on("close", () => clearInterval(timer));
    return;
  }
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
  if (inAudio) headers["Accept-Ranges"] = "bytes";
  if (range) {
    const from = Number(range[1]);
    const to = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
    response.writeHead(206, { ...headers, "Content-Range": `bytes ${from}-${to}/${bytes.length}`, "Content-Length": to - from + 1 });
    return response.end(bytes.subarray(from, to + 1));
  }
  response.writeHead(200, { ...headers, "Content-Length": bytes.length }).end(bytes);
}).listen(Number(process.env.WEB_PORT ?? 8770), "127.0.0.1", () => console.log("web ready"));
