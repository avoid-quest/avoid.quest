// drive.mjs <new|main> <scene,scene…>: one Couch on this machine, one iPhone in the simulator, one device that only sends commands.
import { spawn } from "node:child_process"; import { networkInterfaces } from "node:os"; import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os";
import { openCore, openRemote, openPage, nap, say, ok, keep, bad, OUT } from "./lib.mjs"; import { openPhone } from "./phone.mjs"; import { openEars } from "./ears.mjs"; import * as scenes from "./scenes.mjs";
const [version, wanted] = process.argv.slice(2), { UDID: udid, BUILDS, MEDIA, TOP = "62", SOX = "/opt/homebrew/bin/sox", EARS = "BlackHole 2ch" } = process.env;
const lan = process.env.LAB_LAN ?? Object.values(networkInterfaces()).flat().find((a) => a.family === "IPv4" && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))?.address; const port = version === "new" ? 4801 : 4802, M = "http://127.0.0.1:4850";
const media = spawn(process.execPath, [new URL("./media.mjs", import.meta.url).pathname, MEDIA, "4850"], { stdio: ["ignore", "pipe", "inherit"] }); let asked = ""; media.stdout.on("data", (d) => { asked += d; });
const core = await openCore(`${BUILDS}/${version}`, { port, data: mkdtempSync(`${tmpdir()}/couch-`), host: process.env.LAB_LAN ?? "0.0.0.0" }), remote = await openRemote(core), page = openPage(core), phone = openPhone({ udid, page, top: Number(TOP) });
const ears = openEars(SOX, ["-q", "-t", "coreaudio", EARS, "-t", "raw", "-r", "16000", "-c", "1", "-b", "16", "-e", "signed-integer", "-"]); await nap(1500);
say(`#### ${version} on ${process.env.DEVICE ?? ""} ${process.env.IOS ?? ""}, address https://${lan ? "<this machine>" : "none"}:${port}, ears ${ears.works() ? "listen" : `are deaf: ${ears.said()}`}`);
await remote.api("/api/radio/playlists", { name: "Lab", url: `${M}/radio.m3u`, guideUrl: null }).catch((e) => say("   radio playlist:", String(e).slice(0, 160)));
const id = () => remote.device("iPhone");
const lab = { version, core, remote, page, phone, ears, M, lan, port, udid, id, url: `${lan === "127.0.0.1" ? "http" : "https"}://${lan}:${port}`,
  /** The other device chooses something for the phone. */
  give: (file, title, { queue = false } = {}) => remote.run({ type: "enqueueWeb", entryId: Math.random().toString(36).slice(2), url: file.startsWith("http") ? file : `${M}/${file}`, title, ...(queue ? {} : { deviceId: id(), playNow: true }) }),
  stop: async () => { await remote.run({ type: "stop", playbackId: remote.state.player?.playbackId }).catch(() => {}); await nap(600); },
  status: () => `Core says ${remote.state.playbacks?.at(-1)?.status ?? remote.state.player?.status}${remote.state.player?.error ? `: ${remote.state.player.error}` : ""}`,
  events: (n = 14) => page.js(`return __lab.events.slice(-${n}).map((e) => e.join(" "))`).catch((e) => [String(e)]),
};
/** Is it heard, and does nothing ask for a tap? */
lab.hear = async (what, note, ms = 9000, from = Date.now()) => {
  const after = ears.works() ? await ears.hears(note, ms, from) : undefined; if (!ears.works()) await nap(Math.min(ms, 4000)); const elements = await page.js("return __lab.sounding(500)").catch((e) => String(e)), toasts = await phone.toasts(), plays = Array.isArray(elements) && elements.some((e) => !e.paused && !e.muted && e.moved > 0.2);
  const is = ears.works() ? after !== undefined : plays; ok(what, is && !toasts.some((t) => /tap/i.test(t)), is ? `after ${after ?? "?"} ms` : `not heard in ${ms} ms (${ears.story(from)}); ${lab.status()}; page ${JSON.stringify(elements).slice(0, 500)}; ${(await lab.events()).join("; ")}`, toasts.length ? `says ${JSON.stringify(toasts)}` : ""); return is;
};
for (const name of wanted.split(",")) { const start = Date.now(); say(`== ${name}`); try { await scenes[name](lab); } catch (e) { bad.push(name); say(`   !! ${name} broke off: ${String(e.stack ?? e).slice(0, 500)}`); await phone.shot(`broke-${name}`).catch(() => {}); keep(`broke-${name}.txt`, await phone.finger("/tree?app=safari").catch(() => "")); } say(`   (${Math.round((Date.now() - start) / 1000)} s)`); const errors = await page.js("return __lab.errors.splice(0)").catch(() => []); if (errors.length) say("   errors in the page:", errors.slice(0, 6)); }
keep("media.txt", asked.slice(-200000)); keep("sound.txt", ears.blocks.map((b) => `${new Date(b.at).toISOString().slice(11, 22)} ${b.rms.toFixed(4)} ${b.notes.join()}`).join("\n")); say(`#### ${bad.length ? `${bad.length} FAILED: ${bad.join("; ")}` : "all ok"}`); ears.close(); media.kill(); await core.stop(); process.exit(0);
