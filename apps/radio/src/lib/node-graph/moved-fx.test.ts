import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { EffectType } from "@/lib/audio/dsp/effects/types";

import { branchBaseGain, isSplitNode } from "./branches";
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

    const settled = open(parallel());
    openDawRuns(false);
    expect(open(parallel())).toEqual(settled);
    expect(open(settled)).toEqual(settled);
  });

  describe("from before Radio's own engine balanced its branches", () => {
    /** A delay beside the dry sound, and an LFO that never moved it in Safari. */
    const echo = {
      edges: [
        cable("src", "echo"),
        cable("src", "out"),
        cable("echo", "out"),
        cable("lfo", "echo", {
          parameter: "feedback",
          sourceHandle: "out:control:main",
          targetHandle: "in:control:parameter",
        }),
      ],
      equalPower: true,
      nodes: [
        station("src", KEXP),
        fx("delay", "echo"),
        node("lfo", "lfo"),
        speakers,
      ],
      version: 2,
    };

    test("is as loud as it was there, once, and its modulation plays", () => {
      openDawRuns(false);
      const opened = open(echo);
      expect(opened.edges.map(({ gain }) => gain)).toEqual(
        [EQUAL_POWER, EQUAL_POWER, 1, 1].map((gain) => expect.closeTo(gain, 10))
      );
      expect(opened.edges.filter(({ muted }) => muted)).toEqual([]);
      expect(open(opened)).toEqual(opened);
    });

    test("stays as it is where openDAW played it", () => {
      const { equalPower: _, ...now } = echo;
      expect(open(echo)).toEqual(open(now));
    });

    test("is turned down in Chromium, too, where openDAW had no room left", () => {
      const ids = Array.from({ length: 10 }, (_, index) => `${index}`);
      const { edges } = open({
        edges: ids.flatMap((id) => [
          cable(`src${id}`, `echo${id}`),
          cable(`src${id}`, "out"),
          cable(`echo${id}`, "out"),
        ]),
        equalPower: true,
        nodes: [
          ...ids.flatMap((id) => [
            station(`src${id}`, { ...KEXP, id }),
            fx("delay", `echo${id}`),
          ]),
          speakers,
        ],
        version: 2,
      });
      expect(
        edges.filter(({ gain }) => gain < 1).map(({ source }) => source)
      ).toEqual(["src8", "src8", "src9", "src9"]);
    });

    test("counts what an effect listened to, once for all that did", () => {
      const ids = Array.from({ length: 6 }, (_, index) => `${index}`);
      const keyed = (id: string, from: string) =>
        cable(from, id, {
          id: `${from}~>${id}`,
          targetHandle: "in:sidechain:key",
        });
      const { edges } = open({
        edges: [
          ...ids.flatMap((id) => [
            cable(`src${id}`, `duck${id}`),
            cable(`src${id}`, "out"),
            cable(`duck${id}`, "out"),
          ]),
          // Six sounds and the talk that two of them listen to leave one input; the last needs two.
          keyed("duck0", "talk"),
          keyed("duck1", "talk"),
          cable("last", "duck"),
          cable("last", "out"),
          cable("duck", "out"),
          keyed("duck", "news"),
        ],
        equalPower: true,
        nodes: [
          station("talk", { ...KEXP, id: "talk" }),
          station("news", { ...KEXP, id: "news" }),
          ...ids.flatMap((id) => [
            station(`src${id}`, { ...KEXP, id }),
            fx("compressor", `duck${id}`),
          ]),
          station("last", { ...KEXP, id: "last" }),
          fx("compressor", "duck"),
          speakers,
        ],
        version: 2,
      });
      expect(
        edges.filter(({ gain }) => gain < 1).map(({ source }) => source)
      ).toEqual(["last", "last"]);
    });

    test("gives openDAW's inputs to shared chains in the order of the patch", () => {
      const ids = Array.from({ length: 10 }, (_, index) => `${index}`);
      const { edges } = open({
        edges: ids.flatMap((id) => [
          cable("one", `mix${id}`),
          cable("two", `mix${id}`),
          cable(`mix${id}`, `echo${id}`),
          cable(`mix${id}`, "out"),
          cable(`echo${id}`, "out"),
        ]),
        equalPower: true,
        nodes: [
          station("one", { ...KEXP, id: "one" }),
          station("two", { ...KEXP, id: "two" }),
          // The last one was made first.
          ...ids
            .toReversed()
            .flatMap((id) => [
              node("merge", `mix${id}`),
              fx("delay", `echo${id}`),
            ]),
          speakers,
        ],
        version: 2,
      });
      expect(
        edges.filter(({ gain }) => gain < 1).map(({ source }) => source)
      ).toEqual(["mix0", "mix0", "mix1", "mix1"]);
    });

    /** A Split into two FX and back, its first branch at 0.707 as every old one. */
    const splitPatch = (
      effect: object,
      first: object,
      more: object[] = []
    ) => ({
      edges: [
        cable("src", "split"),
        branch(1, "one", first),
        branch(2, "two"),
        cable("one", "mix"),
        cable("two", "mix"),
        cable("mix", "out"),
        ...more,
      ],
      equalPower: true,
      nodes: [
        station("src", KEXP),
        fx("fxComposite", "split", effect),
        fx("delay", "one", { enabled: false }),
        fx("delay", "two", { enabled: false }),
        fx("delay", "loose"),
        node("merge", "mix"),
        speakers,
      ],
      version: 2,
    });

    test("can be saved when a learned pan and its cable's pull apart", () => {
      openDawRuns(false);
      const { chains } = createNodeEffectConfig("fxComposite", "split");
      const opened = open(
        splitPatch(
          { chains: chains.map((chain) => ({ ...chain, pan: 0.5 })) },
          { pan: -1 }
        )
      );
      expect(opened.edges[1]?.pan).toBe(-1);
      expect(open(JSON.parse(JSON.stringify(opened)))).toEqual(opened);
    });

    test("turns a branch down once beside a cable that leads nowhere", () => {
      openDawRuns(false);
      const { edges } = open(splitPatch({}, {}, [branch(1, "loose")]));
      expect(edges[1]?.gain).toBeCloseTo(EQUAL_POWER, 10);
    });

    test("keeps a third branch as loud as it was, whatever its Split's chains are at", () => {
      const { chains } = createNodeEffectConfig("fxComposite", "split");
      const old = (gain: number, third = 1) =>
        splitPatch(
          { chains: chains.map((chain) => ({ ...chain, gain })) },
          {},
          [branch(3, "loose", { gain: third }), cable("loose", "mix")]
        );
      /** What the third branch lets through: no chain is saved for it. */
      const third = (raw: unknown) => {
        const { edges, nodes } = open(raw);
        const split = nodes.find(({ id }) => id === "split");
        if (!isSplitNode(split)) {
          throw new Error("The Split is gone");
        }
        const cableOut = edges.find(({ target }) => target === "loose");
        return (
          (cableOut?.gain ?? 0) * branchBaseGain(split, "out:audio:branch-3")
        );
      };
      for (const gain of [Math.SQRT1_2, 0.3]) {
        openDawRuns(true);
        expect(third(old(gain))).toBeCloseTo(Math.SQRT1_2, 10);
        openDawRuns(false);
        expect(third(old(gain))).toBeCloseTo(0.5, 10);
      }
      openDawRuns(true);
      const loudest = open(old(0.3, 4));
      expect(open(JSON.parse(JSON.stringify(loudest)))).toEqual(loudest);
    });

    test("leaves a Split that is off alone in Chromium, and not in Safari", () => {
      const off = splitPatch({ enabled: false }, {});
      expect(open(off).edges[1]?.gain).toBe(1);
      openDawRuns(false);
      expect(open(off).edges[1]?.gain).toBeCloseTo(EQUAL_POWER, 10);
    });

    test("keeps both ears of a panned branch, also on top of a learned pan", () => {
      openDawRuns(false);
      const split = fx("fxComposite", "split");
      const { effect } = split.data as {
        effect: { chains: { pan: number }[] };
      };
      for (const chain of effect.chains) {
        chain.pan = 0.25;
      }
      const { edges } = open({
        edges: [
          cable("src", "split"),
          branch(1, "one", { pan: 0.25 }),
          branch(2, "two", { pan: -0.75 }),
          cable("one", "mix"),
          cable("two", "mix"),
          cable("mix", "out"),
        ],
        equalPower: true,
        nodes: [
          station("src", KEXP),
          split,
          fx("delay", "one"),
          fx("delay", "two"),
          node("merge", "mix"),
          speakers,
        ],
        version: 2,
      });
      const ears = edges.slice(1, 3).map(({ gain, pan = 0 }) => {
        const total = 0.25 + pan;
        return [
          gain * (1 - Math.max(0, total)),
          gain * (1 + Math.min(0, total)),
        ];
      });
      const near = expect.closeTo(Math.cos(Math.PI / 8), 10);
      const far = expect.closeTo(Math.sin(Math.PI / 8), 10);
      expect(ears).toEqual([
        [far, near],
        [near, far],
      ]);
    });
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
