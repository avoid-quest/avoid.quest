import { afterEach, describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import { effect as makeEffect } from "@avoid.quest/media/opendaw";
import { z } from "zod";

import { NODE_GRAPH_VERSION, nodeGraphSchema } from "@/lib/node-graph/schema";
import { instanceOf, partOf, recordOf } from "@/lib/test-values";

import {
  convertStoredSessions,
  readStoredSession,
  withBalanceMark,
} from "./stored-retired-effects";
import { readNewerSource } from "./stored-sources";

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
sessions.updatePlaybackSession("node", (draft) => { draft.masterVolume = 0.25; });
const nodeVolume = sessions.getPlaybackSession("node").masterVolume;
console.log("RESULT" + JSON.stringify({ nodeVolume, opened, saved, taken: deck(), takenNode: sessions.getPlaybackSession("node").graph.nodes[1] }));
process.exit(0);
`;

/** What the page of its own prints. */
const pageSchema = z.object({
  nodeVolume: z.unknown(),
  opened: z.object({
    effect: z.unknown(),
    node: z.unknown(),
    pitch: z.unknown(),
  }),
  saved: z.string(),
  taken: z.unknown(),
  takenNode: z.unknown(),
});
const savedSchema = z.object({
  "s:dj": z.object({
    data: z.object({
      channels: z.array(z.looseObject({ effects: z.array(z.unknown()) })),
    }),
  }),
});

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
  const { nodeVolume, opened, saved, taken, takenNode } = pageSchema.parse(
    JSON.parse(line.slice("RESULT".length))
  );

  expect(opened.effect).toMatchObject({
    id: "limit",
    lookahead: false,
    ratio: 24,
    threshold: -20,
    type: "Compressor",
  });
  expect(opened.node).toMatchObject({
    data: { effect: { equation: "arctan", id: "dist", type: "Waveshaper" } },
    type: "Waveshaper",
  });
  expect(opened.pitch).toMatchObject({ semitones: 7.02, type: "PitchShifter" });
  expect(opened.pitch).not.toHaveProperty("pitchFactor");

  const [first, second] = savedSchema.parse(JSON.parse(saved))["s:dj"].data
    .channels;
  expect(first).toMatchObject({
    effects: [{ threshold: -20, type: "compressor" }],
    volume: 0.5,
  });
  expect(second?.effects[0]).toMatchObject({
    semitones: 7.02,
    type: "pitchShifter",
  });
  expect(saved).not.toContain('"limiter"');
  expect(saved).not.toContain('"distortion"');

  expect(taken).toMatchObject({ threshold: -9, type: "Compressor" });
  expect(takenNode).toMatchObject({ id: "dist", type: "Waveshaper" });
  // The other tab's patch had the last release's version, and still takes changes here.
  expect(nodeVolume).toBe(0.25);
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
  const next = stored(NODE_GRAPH_VERSION + 1);
  expect(convertStoredSessions(next)).toEqual(next);
  expect(convertStoredSessions(stored(2))).toMatchObject({
    "s:node": { data: { graph: { nodes: [{ type: "Compressor" }] } } },
  });
});

const open = (data: unknown) => {
  const rows = convertStoredSessions({ "s:dj": { data, versionKey: "k" } });
  return partOf(rows, "s:dj", "data");
};

const asSaved = (data: unknown) =>
  recordOf(JSON.stringify(data, withBalanceMark));

type Composite = {
  chains: { effects: Composite[]; gain: number; pan: number }[];
};

const isComposite = (effect: unknown): effect is Composite =>
  Array.isArray(partOf(effect, "chains"));

/** The first channel's effects, once a session has been read. */
const effectsOf = (read: unknown) =>
  z
    .array(z.custom<Composite>(isComposite))
    .parse(partOf(read, "channels", 0, "effects"));

const composite = (id: string, pans: number[], effects: Composite[] = []) => ({
  chains: pans.map((pan, order) => ({
    effects,
    gain: Math.SQRT1_2,
    id: `${id}${order}`,
    order,
    pan,
  })),
  enabled: true,
  id,
  type: "fxComposite",
});

/** What each branch leaves of the left and the right side. */
const ears = ({ chains }: Composite) =>
  chains.map(({ gain, pan }) => [
    gain * (1 - Math.max(0, pan)),
    gain * (1 + Math.min(0, pan)),
  ]);

/** The same, as that engine played it until now. */
const earsBefore = ({ chains }: Composite) =>
  chains.map(({ gain, pan }) =>
    [Math.cos, Math.sin].map((side) =>
      expect.closeTo(gain * side(((pan + 1) * Math.PI) / 4), 10)
    )
  );

describe("a session from before Radio's own engine balanced its branches", () => {
  const page: { crossOriginIsolated?: boolean } = globalThis;
  const { AudioWorkletNode } = globalThis;

  /** Whether openDAW runs here, as in Chromium, or not, as in Safari. */
  function openDawRuns(runs: boolean) {
    page.crossOriginIsolated = runs;
    Object.assign(globalThis, {
      AudioWorkletNode: runs ? class {} : AudioWorkletNode,
    });
  }
  afterEach(() => {
    delete page.crossOriginIsolated;
    Object.assign(globalThis, { AudioWorkletNode });
  });

  const session = {
    channels: [
      { effects: [composite("out", [0, 0.5, -1], [composite("in", [0])])] },
    ],
    crossfadePosition: 0.5,
  };
  const patch = { edges: [], nodes: [], version: NODE_GRAPH_VERSION };

  test("sounds the same in Safari, also in a container, and is converted once", () => {
    openDawRuns(false);
    const read = open(session);
    const [before] = session.channels[0]?.effects ?? [];
    const [after] = effectsOf(read);
    if (!(before && after)) {
      throw new Error("The composite is gone");
    }
    expect(ears(after)).toEqual(earsBefore(before));
    expect(after.chains[0]?.effects.map(ears)).toEqual([
      [[expect.closeTo(0.5, 10), expect.closeTo(0.5, 10)]],
    ]);
    // As storage has them.
    expect(open(JSON.parse(JSON.stringify(read, withBalanceMark)))).toEqual(
      read
    );
  });

  test("marks a patch only once Node has settled it, as an old tab can save it until then", () => {
    openDawRuns(false);
    const read = readStoredSession({ graph: patch });
    expect(read).toEqual({ graph: { ...patch, equalPower: true } });
    // Version 2, which that tab can still read.
    const older = { ...patch, version: 2 };
    expect(asSaved(read)).toEqual({ graph: older });
    // In the schema's order: a start that changes nothing saves nothing.
    const flagged = Object.keys(instanceOf(Object, partOf(read, "graph")));
    expect(flagged).toEqual(
      Object.keys(nodeGraphSchema.shape).filter((key) => flagged.includes(key))
    );

    const settled = asSaved({ graph: patch });
    expect(settled).toEqual({ balanced: true, graph: older });
    expect(readStoredSession(settled)).toEqual({ graph: patch });
  });

  test("marks nothing but sessions", () => {
    const parameters = { channels: 2, crossfadePosition: 0, graph: 1 };
    const stored = JSON.stringify({ parameters }, withBalanceMark);
    expect(JSON.parse(stored)).toEqual({ parameters });
  });

  test("keeps its levels where openDAW played it, and leaves the patch to Node", () => {
    openDawRuns(true);
    expect(effectsOf(readStoredSession(session)).map(ears)).toEqual(
      session.channels[0]?.effects.map(ears)
    );
    expect(readStoredSession({ graph: patch })).toEqual({
      graph: { ...patch, equalPower: true },
    });
  });

  test("leaves a patch from a newer release alone", () => {
    const graph = { ...patch, version: NODE_GRAPH_VERSION + 1 };
    expect(readStoredSession({ graph })).toEqual({ graph });
  });
});

describe("a session saved for releases before openDAW's names", () => {
  const position = { x: 0, y: 0 };
  const patch = (...effects: { id: string; type: string }[]) => ({
    edges: effects.map(({ id }) => ({
      id: `to-${id}`,
      parameter: "device.inputGain",
      source: "lfo",
      target: id,
    })),
    nodes: effects.map((each) => ({
      data: { effect: each },
      id: each.id,
      position,
      type: each.type,
    })),
    version: 3,
  });

  test("has their names on a deck, and an effect they lack as one that is off", () => {
    const effects = [
      makeEffect("DattorroReverb", "room", { preDelay: 40 }),
      makeEffect("Corrode", "rust"),
    ];
    const session = { channels: [{ effects, id: "deck-a" }], id: "dj" };
    expect(asSaved(session).channels).toMatchObject([
      {
        effects: [
          { id: "room", preDelayMillis: 40, type: "plateReverb" },
          { enabled: false, id: "rust", type: "waveshaper" },
        ],
      },
    ]);
    expect(
      readStoredSession(
        JSON.parse(JSON.stringify(asSaved(session)), readNewerSource)
      )
    ).toEqual(session);
  });

  test("has a patch of version 2, with the old names on its cables", () => {
    const graph = patch(
      makeEffect("Waveshaper", "shape"),
      makeEffect("Gate", "gate")
    );
    const session = { channels: [], graph, id: "node" };
    expect(asSaved(session).graph).toMatchObject({
      edges: [
        { parameter: "deviceInputGain", target: "shape" },
        { parameter: "device.inputGain", target: "gate" },
      ],
      nodes: [
        { data: { effect: { type: "waveshaper" } }, type: "waveshaper" },
        { data: { effect: { type: "gate" } }, type: "gate" },
      ],
      version: 2,
    });
    expect(readStoredSession(asSaved(session))).toEqual(session);
  });

  test.each([
    ["an effect they lack", makeEffect("Corrode", "rust")],
    ["a value they refuse", makeEffect("StereoTool", "quiet", { volume: -60 })],
  ])("keeps a patch with %s as it is, which they only show", (...[, each]) => {
    const graph = patch(makeEffect("Gate", "gate"), each);
    const session = { channels: [], graph, id: "node" };
    expect(asSaved(session).graph).toEqual(graph);
    expect(readStoredSession(asSaved(session))).toEqual(session);
  });
});
