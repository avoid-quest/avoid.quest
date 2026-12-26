// drive.mjs <new|main> <scene,scene…>: one Couch on this machine, one iPhone in the simulator, one device that only sends commands.
import { spawn } from "node:child_process"; import { networkInterfaces } from "node:os"; import { mkdtempSync } from "node:fs"; import { loadavg, tmpdir } from "node:os";
import { openCore, openRemote, openPage, nap, say, ok, keep, bad, OUT } from "./lib.mjs"; import { openPhone } from "./phone.mjs"; import { openEars } from "./ears.mjs"; import * as scenes from "./scenes.mjs";
const [version, wanted] = process.argv.slice(2), SOX = process.env.SOX ?? "/opt/homebrew/bin/sox", { UDID: udid, BUILDS, MEDIA, TOP = "62", EARS = "BlackHole 2ch" } = process.env;
const lan = process.env.LAB_LAN ?? Object.values(networkInterfaces()).flat().find((a) => a.family === "IPv4" && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))?.address; const port = version === "new" ? 4801 : 4802, M = "http://127.0.0.1:4850";
const media = spawn(process.execPath, [new URL("./media.mjs", import.meta.url).pathname, MEDIA, "4850"], { stdio: ["ignore", "pipe", "inherit"] }); let asked = ""; media.stdout.on("data", (d) => { asked += d; });
const data = mkdtempSync(`${tmpdir()}/couch-`), core = await openCore(`${BUILDS}/${version}`, { port, data, host: process.env.LAB_LAN ?? "0.0.0.0" }), remote = await openRemote(core), page = openPage(core), phone = openPhone({ udid, page, top: Number(TOP), app: process.env.APP || "safari" });
// Core brings its own ffmpeg; that listens better than sox, which loses sound on a busy machine.
let ffmpeg; for (let i = 0; i < 60 && !process.env.SOX && !ffmpeg; i++) { ffmpeg = /ffmpeg is (\S+)/.exec(core.log())?.[1]; await nap(500); }
// A machine that has only just started its simulator may need half a minute for its first sound.
const wakes = async (e) => { for (let i = 0; i < 90 && !e.works(); i++) await nap(500); };
const wayOf = { ffmpeg: () => openEars(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-f", "avfoundation", "-i", `:${EARS}`, "-ac", "1", "-ar", "16000", "-flush_packets", "1", "-f", "s16le", "-"]), sox: () => openEars(SOX, ["-q", "--buffer", "16384", "-t", "coreaudio", EARS, "-t", "raw", "-r", "16000", "-c", "1", "-b", "16", "-e", "signed-integer", "-"]) };
// It has to recognise a song that this machine plays itself: one recording heard every note an octave too high.
let ears; for (const way of process.env.LAB_LAN ? ["sox"] : [...(ffmpeg ? ["ffmpeg"] : []), "sox", ...(ffmpeg ? ["ffmpeg"] : []), "sox"]) { ears?.close(); ears = wayOf[way](); await wakes(ears); if (process.env.LAB_LAN) break; const from = Date.now(); spawn("afplay", ["-t", "3", `${MEDIA}/song-a.mp3`], { stdio: "ignore" }); const ms = await ears.hears("song-a", 9000, from); say(`   ${way} hears a song of this machine after ${ms} ms ${ms === undefined ? `(${ears.story(from)}; ${ears.said().slice(0, 100)})` : ""}`); if (ms !== undefined) break; }
say(`#### ${version} on ${process.env.DEVICE ?? ""} ${process.env.IOS ?? ""}, address https://${lan ? "<this machine>" : "none"}:${port}, ears ${ears.works() ? "listen" : `are deaf: ${ears.said()}`}`);
await remote.api("/api/radio/playlists", { name: "Lab", url: `${M}/radio.m3u`, guideUrl: null }).catch((e) => say("   radio playlist:", String(e).slice(0, 160)));
const id = () => remote.device("iPhone");
const lab = { version, data, core, remote, page, phone, ears, M, lan, port, udid, id, url: process.env.APP === "lab" ? `http://localhost:${port}` : `${lan === "127.0.0.1" ? "http" : "https"}://${lan}:${port}`,
  /** The other device chooses something for the phone. */
  give: (file, title, { queue = false } = {}) => remote.run({ type: "enqueueWeb", entryId: Math.random().toString(36).slice(2), url: file.startsWith("http") ? file : `${M}/${file}`, title, ...(queue ? {} : { deviceId: id(), playNow: true }) }),
  stop: async () => { await remote.run({ type: "stop", playbackId: remote.state.player?.playbackId }).catch(() => {}); await nap(600); },
  status: () => `Core says ${remote.state.playbacks?.at(-1)?.status ?? remote.state.player?.status}${remote.state.player?.error ? `: ${remote.state.player.error}` : ""}`,
  events: (n = 14) => page.js(`return __lab.events.slice(-${n}).map((e) => e.join(" "))`).catch((e) => [String(e)]),
};
/** Is it heard, and does nothing ask for a tap? */
lab.hear = async (what, note, ms = 9000, from = Date.now()) => {
  const after = ears.works() ? await ears.hears(note, ms, from) : undefined; if (!ears.works()) await nap(Math.min(ms, 4000)); const elements = await page.js("return __lab.sounding(500)").catch((e) => String(e)), toasts = await phone.toasts(), plays = Array.isArray(elements) && elements.some((e) => !e.paused && !e.muted && e.moved > 0.2);
  const is = ears.works() ? after !== undefined : plays; ok(what, is && !toasts.some((t) => /tap/i.test(t)), is ? `after ${after ?? "?"} ms` : `not heard in ${ms} ms (${ears.story(from)}); ${lab.status()}; page ${JSON.stringify(elements).slice(0, 500)}; ${(await lab.events()).join("; ")}; taps ${JSON.stringify(await page.js("return __lab.taps.slice(-7)").catch(() => []))}`, toasts.length ? `says ${JSON.stringify(toasts)}` : ""); return is;
};
let left = 1; for (const name of wanted.split(",")) { if (!left) break; const start = Date.now(); say(`== ${name}`); try { await scenes[name](lab); } catch (e) { bad.push(name); if (name === "join") left = 0; say(`   !! ${name} broke off: ${String(e.stack ?? e).slice(0, 500)}`); await phone.shot(`broke-${name}`).catch(() => {}); keep(`broke-${name}.txt`, await phone.finger("/tree?app=safari").catch(() => "")); } say(`   (${Math.round((Date.now() - start) / 1000)} s, load ${loadavg()[0].toFixed(1)})`); const errors = await page.js("return __lab.errors.splice(0)").catch(() => []); if (errors.length) say("   errors in the page:", errors.slice(0, 6)); }
keep("media.txt", asked.slice(-200000)); keep("sound.txt", ears.blocks.map((b) => `${new Date(b.at).toISOString().slice(11, 22)} ${b.rms.toFixed(4)} ${b.notes.join()}`).join("\n")); say(`#### ${bad.length ? `${bad.length} FAILED: ${bad.join("; ")}` : "all ok"}`); ears.close(); media.kill(); await core.stop(); process.exit(0);
