import { expect, test } from "bun:test";
import { resolve } from "node:path";

import { convertStoredSessions } from "./stored-retired-effects";

/**
 * A page of its own, because the sessions collection reads storage once, as
 * its module loads: sessions an older release stored, one edit, and then a
 * write from a tab that still runs that release.
 */
const PAGE = `
const state = new Map();
const localStorage = {
  clear: () => state.clear(), getItem: (key) => state.get(key) ?? null,
  key: (index) => [...state.keys()][index] ?? null, get length() { return state.size; },
  removeItem: (key) => state.delete(key), setItem: (key, value) => state.set(key, value),
};
const window = Object.assign(new EventTarget(), { localStorage, sessionStorage: { ...localStorage, getItem: () => null, setItem: () => {} } });
Object.assign(globalThis, { window }); Object.defineProperty(globalThis, "localStorage", { configurable: true, value: localStorage }); Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: window.sessionStorage });
const KEY = "radio-app-playback-sessions";
const fx = (type, id, params) => ({ dryWet: 1, enabled: true, id, inputGain: 1, order: 0, outputGain: 1, type, ...params });
const channel = (id, role, effects) => ({ autoplay: true, channelFilter: 0, cueEnabled: false, effects, effectsDryWet: 1, filter: { enabled: false, frequency: 1000, gain: 0, Q: 1, type: "lowpass" }, id, muted: false, order: 0, pan: 0, radio: null, repeat: false, role, speed: 1, volume: 1 });
const base = { activeChannelId: null, crossfadePosition: 0.5, headphoneVolume: 1, masterVolume: 1, tempo: 120 };
const position = { x: 0, y: 0 };
const cable = (id, source, target) => ({ gain: 1, id, muted: false, source, sourceHandle: "out:audio:main", target, targetHandle: "in:audio:main" });
const rows = (threshold, versionKey) => JSON.stringify({
  "s:dj": { data: { ...base, channels: [channel("deck-a", "deck-a", [fx("limiter", "limit", { threshold })]), channel("deck-b", "deck-b", [fx("pitchShifter", "pitch", { pitchFactor: 1.5 })])], id: "dj" }, versionKey },
  "s:node": { data: { ...base, channels: [], graph: { edges: [cable("e1", "kexp", "dist"), cable("e2", "dist", "speakers")], nodes: [
    { data: { muted: false, radio: { id: "kexp", name: "KEXP", streamUrl: "https://k.test/a.mp3" }, strip: { pan: 0, solo: false, trimDb: 0 }, volume: 1 }, id: "kexp", position, type: "station" },
    { data: { effect: fx("distortion", "dist", { amount: 50, oversample: "2x" }) }, id: "dist", position, type: "distortion" },
    { data: { muted: false }, id: "speakers", position, type: "speakers" },
  ], version: 2, viewport: { x: 0, y: 0, zoom: 1 } }, id: "node" }, versionKey },
});
localStorage.setItem(KEY, rows(-20, "old-1"));
const sessions = await import("./src/lib/collections/playback-sessions.ts");
await sessions.initializePlaybackSessions();
const deck = () => sessions.getPlaybackChannel("dj", "deck-a").effects[0];
const opened = { effect: deck(), node: sessions.getPlaybackSession("node").graph.nodes[1], pitch: sessions.getPlaybackChannel("dj", "deck-b").effects[0] };
sessions.updatePlaybackChannel("dj", "deck-a", (draft) => { draft.volume = 0.5; });
await new Promise((done) => setTimeout(done, 20));
const saved = localStorage.getItem(KEY);
localStorage.setItem(KEY, rows(-9, "old-2"));
window.dispatchEvent(Object.assign(new Event("storage"), { key: KEY, storageArea: localStorage }));
await new Promise((done) => setTimeout(done, 20));
console.log("RESULT" + JSON.stringify({ opened, saved, taken: deck(), takenNode: sessions.getPlaybackSession("node").graph.nodes[1] }));
process.exit(0);
`;

test("sessions stored with retired effects open, save and arrive from another tab converted", async () => {
  const page = Bun.spawn([process.execPath, "-e", PAGE], {
    cwd: resolve(import.meta.dir, "../../.."),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [output, errors] = await Promise.all([
    new Response(page.stdout).text(),
    new Response(page.stderr).text(),
  ]);
  const line = output.split("\n").find((entry) => entry.startsWith("RESULT"));
  if (!line) {
    throw new Error(`${output}\n${errors}`);
  }
  const { opened, saved, taken, takenNode } = JSON.parse(
    line.slice("RESULT".length)
  );

  expect(opened.effect).toMatchObject({
    id: "limit",
    lookahead: false,
    ratio: 24,
    threshold: -20,
    type: "compressor",
  });
  expect(opened.node).toMatchObject({
    data: { effect: { equation: "arctan", id: "dist", type: "waveshaper" } },
    type: "waveshaper",
  });
  expect(opened.pitch).toMatchObject({ semitones: 7.02, type: "pitchShifter" });
  expect(opened.pitch).not.toHaveProperty("pitchFactor");

  const rows = JSON.parse(saved);
  expect(rows["s:dj"].data.channels[0]).toMatchObject({
    effects: [{ threshold: -20, type: "compressor" }],
    volume: 0.5,
  });
  // The last release reads the factor, should someone go back to it.
  expect(rows["s:dj"].data.channels[1].effects[0]).toMatchObject({
    pitchFactor: expect.closeTo(1.5, 3),
    semitones: 7.02,
  });
  expect(saved).not.toContain('"limiter"');
  expect(saved).not.toContain('"distortion"');

  expect(taken).toMatchObject({ threshold: -9, type: "compressor" });
  expect(takenNode).toMatchObject({ id: "dist", type: "waveshaper" });
});

test("a patch from a newer release stays as it is", () => {
  const effect = {
    enabled: true,
    id: "limit",
    threshold: -20,
    type: "limiter",
  };
  const stored = (version: number) => ({
    "s:node": {
      data: {
        channels: [],
        graph: {
          edges: [],
          nodes: [{ data: { effect }, id: "limit", type: "limiter" }],
          version,
        },
      },
      versionKey: "key",
    },
  });
  expect(convertStoredSessions(stored(3))).toEqual(stored(3));
  expect(convertStoredSessions(stored(2))).not.toEqual(stored(2));
});
