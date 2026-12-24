import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { EffectType } from "@/lib/audio/dsp/effects/types";

import { createNodeEffectConfig } from "./catalogue";
import { openNodeGraph } from "./moved-fx";

const position = { x: 0, y: 0 };
const EQUAL_POWER = Math.SQRT1_2;

const node = (type: string, id: string, data: object = {}) => ({
  data,
  id,
  position,
  type,
});
const fx = (type: EffectType, id: string, params: object = {}) =>
  node(type, id, {
    effect: { ...createNodeEffectConfig(type, id), enabled: true, ...params },
  });
const retired = (
  type: "distortion" | "limiter" | "pitchShifter",
  id: string,
  params = {}
) =>
  node(type, id, {
    effect: {
      dryWet: 1,
      enabled: true,
      id,
      inputGain: 1,
      order: 0,
      outputGain: 1,
      type,
      ...params,
    },
  });
const station = (id: string, radio: object | null) =>
  node("station", id, { radio });
const KEXP = { name: "KEXP", streamUrl: "https://k.test/a.mp3" };
const speakers = node("speakers", "out");
const cable = (source: string, target: string, params: object = {}) => ({
  id: `${source}>${target}`,
  source,
  sourceHandle: "out:audio:main",
  target,
  targetHandle: "in:audio:main",
  ...params,
});
const branch = (index: number, target: string, params: object = {}) =>
  cable("split", target, {
    sourceHandle: `out:audio:branch-${index}`,
    ...params,
  });

function open(raw: unknown) {
  const opened = openNodeGraph(raw);
  if (opened.status !== "ok") {
    throw new Error(`Expected the patch to open: ${JSON.stringify(opened)}`);
  }
  return opened.graph;
}

/** The gain of every cable that isn't at 1, by id. */
function turnedDown(nodes: object[], edges: object[]) {
  const { edges: opened } = open({ edges, nodes, version: 2 });
  return Object.fromEntries(
    opened
      .filter(({ gain }) => gain !== 1)
      .map(({ gain, id }) => [id, Number(gain.toFixed(4))])
  );
}

const DOWN = Number(EQUAL_POWER.toFixed(4));

describe("a patch whose Limiter, Distortion or Pitch Shifter moved to openDAW", () => {
  const page = globalThis as { crossOriginIsolated?: boolean };
  const { AudioWorkletNode } = globalThis;

  /** Whether openDAW runs here, as in Chromium, or not, as in Safari. */
  function openDawRuns(runs: boolean) {
    page.crossOriginIsolated = runs;
    Object.assign(globalThis, {
      AudioWorkletNode: runs ? class {} : AudioWorkletNode,
    });
  }
  beforeEach(() => openDawRuns(true));
  afterEach(() => {
    delete page.crossOriginIsolated;
    Object.assign(globalThis, { AudioWorkletNode });
  });

  /** Distortion beside the dry sound, the way to run an effect in parallel. */
  const parallel = (radio: object | null = KEXP) => ({
    edges: [cable("src", "dist"), cable("src", "out"), cable("dist", "out")],
    nodes: [station("src", radio), retired("distortion", "dist"), speakers],
    version: 2,
  });

  test("plays a fan-out without a Split as loud as before", () => {
    const { edges, nodes } = parallel();
    expect(turnedDown(nodes, edges)).toEqual({
      "src>dist": DOWN,
      "src>out": DOWN,
    });
  });

  test("turns down each branch of a Split by its own pan, the third too", () => {
    const delays = ["one", "two", "three"].map((id) => fx("delay", id));
    expect(
      turnedDown(
        [
          station("src", KEXP),
          fx("fxComposite", "split"),
          ...delays,
          node("merge", "mix"),
          retired("limiter", "limit"),
          speakers,
        ],
        [
          cable("src", "split"),
          branch(1, "one"),
          branch(2, "two", { pan: -0.5 }),
          branch(3, "three"),
          cable("one", "mix"),
          cable("two", "mix"),
          cable("three", "mix"),
          cable("mix", "limit"),
          cable("limit", "out"),
        ]
      )
    ).toEqual({
      "split>one": DOWN,
      "split>three": DOWN,
      "split>two": Number(Math.cos(Math.PI / 8).toFixed(4)),
    });
  });

  test("turns two cables on one of a Split's ports down twice, as it nested them", () => {
    const delays = ["one", "two", "three"].map((id) => fx("delay", id));
    expect(
      turnedDown(
        [
          station("src", KEXP),
          fx("fxComposite", "split"),
          ...delays,
          node("merge", "mix"),
          retired("limiter", "limit"),
          speakers,
        ],
        [
          cable("src", "split"),
          branch(1, "one", { pan: 1 }),
          branch(1, "two"),
          branch(2, "three"),
          cable("one", "mix"),
          cable("two", "mix"),
          cable("three", "mix"),
          cable("mix", "limit"),
          cable("limit", "out"),
        ]
      )
    ).toEqual({ "split>one": DOWN, "split>three": DOWN, "split>two": 0.5 });
  });

  test("leaves the chains that stay on their engine, whatever feeds them", () => {
    const split = [
      fx("fxComposite", "split"),
      fx("delay", "one"),
      fx("delay", "two"),
      node("merge", "mix"),
    ];
    const into = (source: string) => [
      cable(source, "split"),
      branch(1, "one"),
      branch(2, "two"),
      cable("one", "mix"),
      cable("two", "mix"),
    ];
    // A Pan parts the chain: the Split behind it always played in openDAW.
    expect(
      turnedDown(
        [
          station("src", KEXP),
          retired("limiter", "limit"),
          node("pan", "pan", { pan: 0.2 }),
          ...split,
          speakers,
        ],
        [
          cable("src", "limit"),
          cable("limit", "pan"),
          ...into("pan"),
          cable("mix", "out"),
        ]
      )
    ).toEqual({});
  });

  test("a Pitch Shifter settles its chain like the others, and its cable follows the knob", () => {
    const { edges, nodes } = open({
      edges: [
        cable("src", "split"),
        branch(1, "one"),
        branch(2, "two"),
        cable("one", "mix"),
        cable("two", "mix"),
        cable("mix", "pitch"),
        cable("pitch", "out"),
        cable("lfo", "pitch", {
          parameter: "pitchFactor",
          sourceHandle: "out:control:main",
          targetHandle: "in:control:parameter",
        }),
      ],
      nodes: [
        station("src", KEXP),
        fx("fxComposite", "split"),
        fx("delay", "one"),
        fx("delay", "two"),
        node("merge", "mix"),
        retired("pitchShifter", "pitch", { pitchFactor: 2 }),
        node("lfo", "lfo"),
        speakers,
      ],
      version: 2,
    });
    expect(nodes.find(({ id }) => id === "pitch")).toMatchObject({
      data: { effect: { semitones: 12 } },
      type: "pitchShifter",
    });
    expect(edges.filter(({ gain }) => gain !== 1).map(({ id }) => id)).toEqual([
      "split>one",
      "split>two",
    ]);
    expect(edges.at(-1)).toMatchObject({ muted: true, parameter: "semitones" });
  });

  test("holds modulation anywhere in the chain, as it never played there", () => {
    const { edges } = open({
      edges: [
        cable("src", "limit"),
        cable("limit", "echo"),
        cable("echo", "out"),
        cable("other", "free"),
        cable("free", "out"),
        ...[
          ["limit", "outputGain"],
          ["echo", "outputGain"],
          ["echo", "feedback"],
          ["free", "feedback"],
        ].map(([target = "", parameter]) =>
          cable("lfo", target, {
            id: `lfo>${target}.${parameter}`,
            parameter,
            sourceHandle: "out:control:main",
            targetHandle: "in:control:parameter",
          })
        ),
      ],
      nodes: [
        station("src", KEXP),
        retired("limiter", "limit"),
        fx("delay", "echo"),
        station("other", KEXP),
        fx("delay", "free"),
        node("lfo", "lfo"),
        speakers,
      ],
      version: 2,
    });
    expect(edges.filter(({ muted }) => muted).map(({ id }) => id)).toEqual([
      "lfo>limit.outputGain",
      "lfo>echo.outputGain",
      "lfo>echo.feedback",
    ]);
  });

  test("leaves the modulation that did play: a source's pan and level, a Filter and a Pan", () => {
    const targets = [
      ["src", "pan"],
      ["src", undefined],
      ["src", "trimDb"],
      ["sweep", "frequency"],
      ["after", "pan"],
    ] as const;
    const { edges } = open({
      edges: [
        cable("src", "sweep"),
        cable("sweep", "limit"),
        cable("limit", "after"),
        cable("after", "out"),
        ...targets.map(([target, parameter]) =>
          cable("lfo", target, {
            id: `lfo>${target}.${parameter}`,
            sourceHandle: "out:control:main",
            targetHandle: "in:control:parameter",
            ...(parameter && { parameter }),
          })
        ),
      ],
      nodes: [
        station("src", KEXP),
        node("filter", "sweep", { frequency: 900, type: "lowpass" }),
        retired("limiter", "limit"),
        node("pan", "after", { pan: 0 }),
        node("lfo", "lfo"),
        speakers,
      ],
      version: 2,
    });
    expect(edges).toHaveLength(9);
    expect(edges.filter(({ muted }) => muted)).toEqual([]);
  });

  test("settles once, also for a Station filled later and a patch from Safari", () => {
    const empty = open(parallel(null));
    expect(empty.edges[0]?.gain).toBeCloseTo(EQUAL_POWER, 10);
    expect(empty.moved).toBeUndefined();
    expect(open(empty)).toEqual(empty);

    openDawRuns(false);
    const safari = open(parallel());
    expect(safari.edges.map(({ gain }) => gain)).toEqual([1, 1, 1]);
    openDawRuns(true);
    expect(open(safari)).toEqual(open(parallel()));
  });

  test("leaves a patch whose Limiter was off", () => {
    const { edges, nodes } = parallel();
    const off = nodes.map((entry) =>
      entry.id === "dist"
        ? retired("distortion", "dist", { enabled: false })
        : entry
    );
    expect(turnedDown(off, edges)).toEqual({});
  });
});
