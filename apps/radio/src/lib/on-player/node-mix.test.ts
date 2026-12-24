import { describe, expect, test } from "bun:test";

import { controlsOf } from "@avoid.quest/media/player";

import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";
import { compile } from "@/lib/node-graph/compile";
import { migrateNodeGraph } from "@/lib/node-graph/schema";
import type { NodeGraph } from "@/lib/node-graph/schema";
import { buildNodeGraphFromTemplate } from "@/lib/node-graph/templates";
import type { OutputRoutingSettings } from "@/lib/output-routing.js";

import { besideOthers, CLOCK, nodeMixOf } from "./node-mix";
import type { NodeMix, NodeMixInput, Overlay } from "./node-mix";
import { queueOf } from "./track";

const SPEAKERS: OutputRoutingSettings = {
  cueDelayMs: 0,
  cueOutputId: "phones",
  mainDelayMs: 0,
  mainOutputId: "default",
};

const radio = (id: string) => ({
  enabled: true,
  id,
  name: id,
  streamUrl: `https://radio.example/${id}.mp3`,
});
const node = (id: string, type: string, data: object = {}) => ({
  data,
  id,
  position: { x: 0, y: 0 },
  type,
});
const station = (id: string, data: object = {}) =>
  node(id, "station", { radio: radio(id), ...data });
const fx = (
  id: string,
  type: Parameters<typeof createNodeEffectConfig>[0],
  more: object = {}
) =>
  node(id, type, {
    effect: { ...createNodeEffectConfig(type, id), enabled: true, ...more },
  });
const cable = (source: string, target: string, more: object = {}) => ({
  id: `${source}->${target}`,
  source,
  sourceHandle: "out:audio:main",
  target,
  targetHandle: "in:audio:main",
  ...more,
});
const from = (port: string) => ({ sourceHandle: `out:audio:${port}` });

const graphOf = (nodes: object[], edges: object[]): NodeGraph => {
  const read = migrateNodeGraph({
    edges,
    nodes: [...nodes, node("speakers", "speakers")],
    version: 2,
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  if (read.status !== "ok") {
    throw new Error("The patch of this test is broken");
  }
  return read.graph;
};
const planOf = (graph: NodeGraph) =>
  compile(graph, { crossOriginIsolated: true });

const mixOf = (
  graph: NodeGraph,
  more: Partial<NodeMixInput> = {},
  before?: NodeMix
): NodeMix => {
  const plan = planOf(graph);
  expect(plan.issues).toEqual([]);
  return nodeMixOf(
    {
      down: new Set(),
      held: new Set(),
      masterVolume: 0.8,
      overlays: [],
      plan,
      queues: new Map(
        [...plan.lanes.values()].map((lane) => [
          lane.id,
          queueOf(radio(lane.id)),
        ])
      ),
      speakers: SPEAKERS,
      ...more,
    },
    before
  );
};
/** Where a channel goes, with its levels rounded. */
const sendsOf = ({ channels }: NodeMix, id: string) =>
  Object.fromEntries(
    Object.entries(channels[id]?.to ?? {}).map(([to, level]) => [
      to,
      Math.round(level * 1000) / 1000,
    ])
  );

describe("a patch as a mix", () => {
  test("the Duck template: the talk pushes the music down", () => {
    const { channels, outputs } = mixOf(
      buildNodeGraphFromTemplate("duck", {
        saved: [radio("music"), radio("News")],
      })
    );
    const [key] = Object.keys(channels).filter((id) => id.includes("key"));
    expect(channels["n:src-music"]).toMatchObject({
      effects: [{ id: "duck", sidechain: { channelId: key } }],
      to: { main: 1 },
    });
    expect(channels["n:src-News"]?.to).toEqual({ [key ?? ""]: 1, main: 1 });
    expect(channels[key ?? ""]).toEqual({ to: {} });
    expect(outputs?.main).toMatchObject({ delayMs: 0, volume: 0.8 });
  });

  test("a source keeps its strip, and its cables their gain", () => {
    const mix = mixOf(
      graphOf(
        [
          station("a", {
            muted: true,
            strip: { pan: -0.5, trimDb: -6.0206 },
            volume: 0.3,
          }),
          node("cut", "filter", { frequency: 300, Q: 4, type: "highpass" }),
          node("m", "merge"),
          station("b"),
        ],
        [
          cable("a", "cut"),
          cable("cut", "m", { gain: 0.5 }),
          cable("b", "m"),
          cable("m", "speakers"),
        ]
      )
    );
    expect(mix.channels["n:a"]).toMatchObject({
      effects: [
        { frequency: 300, q: 4, shape: "highpass", type: "nativeFilter" },
      ],
      muted: true,
      pan: -0.5,
      volume: 0.3,
    });
    expect(sendsOf(mix, "n:a")).toEqual({ "sum:m": 0.25 });
    expect(sendsOf(mix, "sum:m")).toEqual({ main: 1 });
  });

  test("a muted cable stays there, silent", () => {
    const mix = mixOf(
      graphOf([station("a")], [cable("a", "speakers", { muted: true })])
    );
    const { main = 0 } = mix.channels["n:a"]?.to ?? {};
    expect(main).toBeGreaterThan(0);
    expect(main).toBeLessThan(0.0001);
  });

  /** How loud the first thing that a channel goes to hears it, through all channels between. */
  const loudness = (mix: NodeMix, id: string): number => {
    const [[to, level] = ["", 0]] = Object.entries(mix.channels[id]?.to ?? {});
    // The player takes no send above that.
    expect(level).toBeLessThanOrEqual(4);
    return to.startsWith("cable:") ? level * loudness(mix, to) : level;
  };

  test("a cable louder than the player's sends goes through more of them", () => {
    const loud = (gainDb: number) =>
      mixOf(
        graphOf(
          [station("a"), node("g", "gain", { gainDb })],
          [cable("a", "g", { gain: 4 }), cable("g", "speakers")]
        )
      );
    expect(loudness(loud(20), "n:a")).toBeCloseTo(40);
    expect(loudness(loud(24), "n:a")).toBeCloseTo(63.4, 1);
    expect(sendsOf(loud(0), "n:a")).toEqual({ main: 4 });
  });

  test("what goes through a Split and what goes past it count as one, however loud they are", () => {
    const heard = (gain: number) => {
      const mix = mixOf(
        graphOf(
          [
            station("a"),
            fx("st", "stereoSplit", { dryWet: 0.5, outputGain: 2 }),
            node("out", "deviceOut", { deviceId: "kitchen" }),
          ],
          [
            cable("a", "st"),
            cable("st", "speakers", { ...from("left"), gain, id: "l" }),
            cable("st", "out", { ...from("right"), id: "r" }),
          ]
        )
      );
      return loudness(mix, "port:0:st");
    };
    expect(heard(1)).toBeCloseTo(2);
    // A cable leaves the dry way alone, as in openDAW.
    expect(heard(4)).toBeCloseTo(5);
  });

  test("a Gain that a modulator lifts keeps the way it has then", () => {
    const graph = graphOf(
      [station("a"), node("g", "gain")],
      [cable("a", "g"), cable("g", "speakers")]
    );
    const queues = new Map([["a", queueOf(radio("a"))]]);
    const at = (value: number, before?: NodeMix) => {
      const target = { edgeId: "g->speakers", kind: "send" } as const;
      return mixOf(graph, { overlays: [{ target, value }], queues }, before);
    };
    const low = at(0.5);
    const high = at(10, low);
    const again = at(0.5, high);
    expect(sendsOf(low, "n:a")).toEqual({ main: 0.5 });
    expect(loudness(high, "n:a")).toBeCloseTo(10);
    expect(loudness(again, "n:a")).toBeCloseTo(0.5);
    expect(again.channels["n:a"]).toBe(high.channels["n:a"]);
  });

  test("the ports of an open Split are channels, and wait for their part", () => {
    const split = fx("st", "stereoSplit", { dryWet: 0.75, outputGain: 0.5 });
    const mix = mixOf(
      graphOf(
        [
          station("a"),
          split,
          node("out", "deviceOut", { deviceId: "kitchen" }),
        ],
        [
          cable("a", "st"),
          cable("st", "out", { ...from("left"), id: "l" }),
          cable("st", "speakers", { ...from("right"), id: "r", pan: -1 }),
        ]
      )
    );
    expect(sendsOf(mix, "split:st")).toEqual({
      "port:0:st": 1,
      "port:1:st": 1,
    });
    expect(mix.channels["port:0:st"]?.effects).toMatchObject([
      { port: 0, type: "nodeSplit" },
    ]);
    // What goes through the branch and what goes past it are one cable here.
    expect(sendsOf(mix, "port:0:st")).toEqual({ "sink:out": 0.5 });
    // A pan is a gain for each side, as in openDAW.
    expect(sendsOf(mix, "port:1:st")).toEqual({ "cable:r": 1, main: 0.125 });
    expect(sendsOf(mix, "cable:r")).toEqual({ main: 0.375 });
    expect(mix.channels["cable:r"]?.effects).toMatchObject([
      { left: 1, right: 0, type: "nodeCable" },
    ]);
  });

  test("outputs have the master volume; one that doesn't play gives way to the main one", () => {
    const graph = graphOf(
      [
        station("a"),
        node("out", "deviceOut", { deviceId: "kitchen", muted: true }),
      ],
      [cable("a", "out"), cable("a", "speakers")]
    );
    const mix = mixOf(graph, {
      speakers: { ...SPEAKERS, mainDelayMs: 90, mainOutputId: "hall" },
    });
    expect(sendsOf(mix, "n:a")).toEqual({ main: 1, "sink:out": 1 });
    expect(mix.outputs).toMatchObject({
      cue: { deviceId: "phones" },
      main: { delayMs: 90, deviceId: "hall", volume: 0.8 },
      "sink:out": { deviceId: "kitchen", muted: true, volume: 0.8 },
      "spare:out": { delayMs: 90, deviceId: "hall", muted: true },
    });
    const down = mixOf(graph, { down: new Set(["out"]) });
    expect(sendsOf(down, "n:a")).toEqual({ main: 1, "spare:out": 1 });
  });

  test("a microphone goes past the delay of the main speaker", () => {
    const graph = graphOf(
      [node("mic", "deviceIn", { deviceId: "default" }), station("a")],
      [cable("mic", "speakers"), cable("a", "speakers")]
    );
    const speakers = { ...SPEAKERS, mainDelayMs: 90 };
    const delayed = mixOf(graph, { speakers });
    expect(sendsOf(delayed, "n:mic")).toEqual({ direct: 1 });
    expect(sendsOf(delayed, "n:a")).toEqual({ main: 1 });
    expect(sendsOf(mixOf(graph), "n:mic")).toEqual({ main: 1 });
  });

  test("a microphone does so too in place of a device that doesn't play", () => {
    const graph = graphOf(
      [
        node("mic", "deviceIn", { deviceId: "default" }),
        station("a"),
        node("out", "deviceOut", { deviceId: "kitchen", muted: true }),
      ],
      [cable("mic", "out"), cable("a", "out")]
    );
    const down = new Set(["out"]);
    const speakers = {
      ...SPEAKERS,
      mainDelayMs: 90,
      mainOutputId: "hall",
    };
    const mix = mixOf(graph, { down, speakers });
    expect(sendsOf(mix, "n:mic")).toEqual({ "live:out": 1 });
    expect(sendsOf(mix, "n:a")).toEqual({ "spare:out": 1 });
    expect(mix.outputs?.["live:out"]).toMatchObject({
      delayMs: 0,
      deviceId: "hall",
      muted: true,
      volume: 0.8,
    });
    expect(sendsOf(mixOf(graph, { down }), "n:mic")).toEqual({
      "spare:out": 1,
    });
  });

  test("what moves for now is heard, and isn't in the patch", () => {
    const graph = graphOf(
      [
        station("a"),
        node("p", "pan", { pan: 0.25 }),
        fx("e", "delay"),
        station("b"),
      ],
      [
        cable("a", "e"),
        cable("b", "e"),
        cable("e", "p"),
        cable("p", "speakers"),
      ]
    );
    const overlays: Overlay[] = [
      { target: { kind: "pan", laneId: "p" }, value: -1 },
      { target: { edgeId: "a->e", kind: "send" }, value: 0.1 },
      {
        target: { effectId: "e", field: "dryWet", kind: "effect", laneId: "e" },
        value: 0.2,
      },
    ];
    const still = mixOf(graph);
    const moved = mixOf(graph, { overlays }, still);
    expect(still.channels["pan:p"]?.pan).toBe(0.25);
    expect(moved.channels["pan:p"]?.pan).toBe(-1);
    expect(sendsOf(moved, "n:a")).toEqual({ "unit:e": 0.1 });
    expect(moved.channels["unit:e"]?.effects).toMatchObject([{ dryWet: 0.2 }]);
    expect(moved.channels["n:b"]).toBeDefined();
  });

  test("what doesn't change stays the same object, which the player skips", () => {
    const graph = (volume: number) =>
      graphOf(
        [station("a", { volume }), station("b"), fx("e", "delay")],
        [cable("a", "e"), cable("b", "e"), cable("e", "speakers")]
      );
    const queues = new Map(["a", "b"].map((id) => [id, queueOf(radio(id))]));
    const before = mixOf(graph(1), { queues });
    const after = mixOf(graph(0.5), { queues }, before);
    expect(after.channels["n:a"]).not.toBe(before.channels["n:a"]);
    expect(after.channels["n:b"]).toBe(before.channels["n:b"]);
    expect(after.channels["unit:e"]).toBe(before.channels["unit:e"]);
    expect(after.outputs).toBe(before.outputs);
  });

  test("modulators get a channel of their own that nobody hears", () => {
    const graph = graphOf(
      [station("a"), node("lfo", "lfo"), node("p", "pan")],
      [
        cable("a", "p"),
        cable("p", "speakers"),
        {
          depth: 0.5,
          id: "c",
          parameter: "pan",
          source: "lfo",
          sourceHandle: "out:control:main",
          target: "p",
          targetHandle: "in:control:parameter",
        },
      ]
    );
    const mix = mixOf(graph);
    expect(mix.channels[CLOCK]?.to).toEqual({});
    expect(controlsOf(mix, CLOCK).length).toBeGreaterThan(0);
    expect(mixOf(buildNodeGraphFromTemplate("blank")).channels).toEqual({});
  });

  test("a chain waits for its effects only beside another way from the same place", () => {
    const parts = [station("a"), station("b"), fx("e", "delay")];
    const alone = [cable("a", "e"), cable("b", "e"), cable("e", "speakers")];
    expect(besideOthers(planOf(graphOf(parts, alone)))).toEqual([]);
    const graph = graphOf(parts, [...alone, cable("a", "speakers")]);
    expect(besideOthers(planOf(graph))).toEqual(["unit:e"]);
    const held = mixOf(graph, { held: new Set(["unit:e"]) });
    expect(held.channels["unit:e"]?.volume).toBe(0);
  });
});
