// Listens to what the machine plays, as it is played: which of the lab's notes is heard, and when it began.
import { spawn } from "node:child_process";
export const NOTES = { 440: "song-a", 587: "song-b", 740: "song-c", 494: "short-a", 659: "short-b", 523: "long", 880: "station", 1047: "film", 1319: "film-b", 988: "short-film", 1175: "upright", 1568: "apart", 1760: "tv" };
const RATE = 16000, BLOCK = 1600;
const power = (x, hertz) => { const c = 2 * Math.cos((2 * Math.PI * hertz) / RATE); let a = 0, b = 0; for (const v of x) { const s = v + c * a - b; b = a; a = s; } return Math.sqrt(Math.max(0, a * a + b * b - c * a * b)) / (x.length / 2); };
export function openEars(command, args, env) {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }), blocks = []; let rest = Buffer.alloc(0), said = "";
  child.stderr.on("data", (d) => { said = (said + d).slice(-600); }); child.on("error", (e) => { said += e; });
  child.stdout.on("data", (d) => {
    rest = Buffer.concat([rest, d]);
    while (rest.length >= BLOCK * 2) {
      const x = new Float32Array(BLOCK); let sum = 0; for (let i = 0; i < BLOCK; i++) { x[i] = rest.readInt16LE(i * 2) / 32768; sum += x[i] * x[i]; } rest = rest.subarray(BLOCK * 2);
      const rms = Math.sqrt(sum / BLOCK), heard = []; if (rms > 0.0005) for (const hertz of Object.keys(NOTES)) { const p = power(x, Number(hertz)); if (p > rms * 0.5) heard.push([NOTES[hertz], p]); }
      blocks.push({ at: Date.now(), rms, notes: heard.sort((a, b) => b[1] - a[1]).map(([n]) => n) }); if (blocks.length > 60000) blocks.shift();
    }
  });
  const since = (t) => blocks.filter((b) => b.at >= t);
  return {
    works: () => blocks.length > 0, said: () => said, blocks,
    /** When `note` was first heard after `from` for 0.3 s, in ms after it; undefined if it wasn't within `ms`. */
    async hears(note, ms, from = Date.now()) {
      for (;;) { const l = since(from); for (let i = 0; i + 2 < l.length; i++) if (l.slice(i, i + 3).every((b) => (note === "any" ? b.rms > 0.003 : b.notes.includes(note)))) return l[i].at - from; if (Date.now() - from > ms && (blocks.at(-1)?.at ?? 0) > from + ms) return undefined; if (Date.now() - from > ms + 6000) return undefined; await new Promise((r) => setTimeout(r, 60)); }
    },
    /** What was heard since `from`: each note with how long, "-" is silence. */
    story(from, to = Date.now()) { const out = []; for (const b of since(from)) { if (b.at > to) break; const n = b.notes[0] ?? (b.rms > 0.003 ? "?" : "-"); if (out.at(-1)?.[0] === n) out.at(-1)[1] += 0.1; else out.push([n, 0.1]); } return out.filter(([, s]) => s > 0.15).map(([n, s]) => `${n} ${s.toFixed(1)}`).join(", "); },
    close: () => child.kill("SIGKILL"),
  };
}
