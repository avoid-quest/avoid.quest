// The lab's hands: Core, a second device that only sends commands, the page, the finger, and a list of what was found.
import { spawn } from "node:child_process"; import { randomBytes } from "node:crypto"; import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
export const nap = (ms) => new Promise((r) => setTimeout(r, ms));
export const OUT = process.env.OUT ?? "./out"; mkdirSync(OUT, { recursive: true });
export async function openCore(folder, { port, data, host = "0.0.0.0", node = process.execPath, hook = new URL("./hook.mjs", import.meta.url).pathname, log = `${OUT}/core.txt` }) {
  mkdirSync(data, { recursive: true, mode: 0o700 }); let text = "", core;
  const start = async () => { text = ""; core = spawn(node, ["--import", hook, "build/core.mjs"], { cwd: folder, env: { ...process.env, COUCH_DATA_DIR: data, COUCH_HOST: host, COUCH_PORT: String(port), NODE_DISABLE_COMPILE_CACHE: "1" } }); for (const o of [core.stdout, core.stderr]) o.on("data", (d) => { text += d; appendFileSync(log, d); }); for (let i = 0; i < 400 && !/Pairing code: \d+/.test(text); i++) await nap(50); if (!/Pairing code/.test(text)) throw new Error(`Core didn't start: ${text.slice(-1500)}`); };
  await start(); const stop = () => new Promise((r) => { core.once("exit", r); core.kill("SIGTERM"); setTimeout(() => core.kill("SIGKILL"), 5000).unref(); });
  return { port, origin: `http://127.0.0.1:${port}`, code: () => /Pairing code: (\d+)/.exec(text)[1], log: () => text, stop, restart: async (ms = 0) => { await stop(); await nap(ms); await start(); } };
}
/** A second device without a screen: sends commands and keeps what Core says. */
export async function openRemote(core, name = "Laptop", more = "") {
  const headers = { "content-type": "application/json", origin: core.origin }, paired = await (await fetch(`${core.origin}/api/pair`, { method: "POST", headers, body: JSON.stringify({ code: core.code(), id: randomBytes(32).toString("base64url"), name }) })).json(); if (!paired.token) throw new Error(`not paired: ${JSON.stringify(paired)}`);
  const state = {}, waiting = new Map(); let socket, id = 0, closed = false;
  const connect = () => new Promise((done, fail) => { socket = new WebSocket(`${core.origin.replace("http", "ws")}/api/ws?token=${paired.token}&device=${paired.device.id}${more}`, { headers: { origin: core.origin } }); socket.onerror = () => fail(new Error("the remote can't connect")); const mine = socket; socket.onclose = () => { if (socket === mine) setTimeout(() => { if (socket === mine && !closed) connect().catch(() => {}); }, 500); }; socket.onmessage = ({ data }) => { const m = JSON.parse(data); for (const k of ["state", "couch", "playback"]) if (m.type === k) Object.assign(state, m[k]); if (m.type === "outputs") state.outputs = m.outputs; if (m.type === "queue") state.queue = m.queue; if (m.type === "clock") state.clock = m; if (m.type === "result") { waiting.get(m.requestId)?.(m); waiting.delete(m.requestId); } if (m.type === "state" || m.type === "couch") done(); }; });
  await connect();
  // A machine too busy to answer Core's ping loses its connection; a person's laptop would come back, too.
  const run = async (action) => { if (socket.readyState !== 1) await connect(); return new Promise((done, fail) => { const requestId = `r${++id}`; waiting.set(requestId, (m) => (m.ok ? done(m) : fail(new Error(`${action.type}: ${m.error}`)))); setTimeout(() => fail(new Error(`${action.type}: no answer`)), 25000).unref(); socket.send(JSON.stringify({ type: "command", requestId, action })); }); };
  const api = async (path, body, method = body === undefined ? "GET" : "POST") => { const r = await fetch(`${core.origin}${path}`, { method, headers: { ...headers, authorization: `Bearer ${paired.token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), t = await r.text(); if (!r.ok) throw new Error(`${r.status} ${t.slice(0, 200)}`); try { return JSON.parse(t); } catch { return t; } };
  const until = async (what, test, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await nap(40)) if (test(state)) return state; throw new Error(`${what} never came: ${JSON.stringify({ status: state.player?.status, error: state.player?.error, playbacks: state.playbacks?.map((p) => [p.status, p.title]) })}`); };
  return { api, run, state, until, connect, close: () => { closed = true; socket.close(); }, id: paired.device.id, device: (n) => state.devices?.find((d) => d.name === n)?.id };
}
/** The page through its door in Core. Nothing it runs counts as a tap. */
export const openPage = (core) => {
  const js = async (body, ms = 20000, page = "last") => { const r = await (await fetch(`${core.origin}/__lab/eval?page=${page}&ms=${ms}`, { method: "POST", body })).json(); if ("error" in r) throw new Error(`page: ${r.error}`); return r.ok; };
  const until = async (what, test, ms = 15000) => { let last; for (const end = Date.now() + ms; Date.now() < end; await nap(150)) try { last = await js(`return ${test}`, 4000); if (last) return last; } catch (e) { last = String(e); } throw new Error(`page: ${what} never came (${JSON.stringify(last)})`); };
  return { js, until, notes: async () => (await fetch(`${core.origin}/__lab/notes`)).json(), open: async () => (await fetch(`${core.origin}/__lab/open`)).json(), asked: async (since) => (await fetch(`${core.origin}/__lab/asked?since=${since}`)).json(), pages: async () => (await (await fetch(`${core.origin}/__lab/pages`)).json()).filter((p) => !/HeadlessChrome|Macintosh/.test(p.agent)), others: async () => (await (await fetch(`${core.origin}/__lab/pages`)).json()).filter((p) => /HeadlessChrome|Macintosh/.test(p.agent)) };
};
const lines = []; export const bad = [];
export const say = (...x) => { const t = x.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join(" "); lines.push(t); console.log(t); appendFileSync(`${OUT}/report.txt`, `${t}\n`); };
export const ok = (what, is, ...more) => { if (!is) bad.push(what); say(`   ${is ? "ok  " : "FAIL"} ${what}${more.length ? `: ${more.map((m) => (typeof m === "string" ? m : JSON.stringify(m))).join(" ")}` : ""}`); return is; };
export const keep = (name, value) => writeFileSync(`${OUT}/${name}`, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 1));
