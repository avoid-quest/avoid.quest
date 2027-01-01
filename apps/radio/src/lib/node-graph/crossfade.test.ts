import { describe, expect, test } from "bun:test";

import type { OutputRoutingSettings } from "@/lib/output-routing.js";
import { nodeMixOf } from "@/lib/player/node-mix";
import type { NodeMix, Overlay } from "@/lib/player/node-mix";
import { recordOf } from "@/lib/test-values";

import { createNodeEffectConfig } from "./catalogue";
import { compile } from "./compile";
import { crossfadeGain } from "./crossfade";
import {
  insertNodeOnEdge,
  removeNodesHealed,
  setNativeParams,
} from "./graph-edits";
import { autoConnection, createPaletteNode } from "./palette";
import { bindParam, mapParamValue } from "./param-binding";
import { migrateNodeGraph } from "./schema";
import type { NodeGraph } from "./schema";

const SPEAKERS: OutputRoutingSettings = {
  cueDelayMs: 0,
  cueOutputId: "phones",
  mainDelayMs: 0,
  mainOutputId: "default",
};

const node = (id: string, type: string, data: object = {}) => ({
  data,
  id,
  position: { x: 0, y: 0 },
  type,
});
const station = (id: string, data: object = {}) =>
  node(id, "station", {
    radio: { id, name: id, streamUrl: `https://radio.example/${id}.mp3` },
    ...data,
  });
const fx = (
  id: string,
  type: Parameters<typeof createNodeEffectConfig>[0],
  more: object = {}
) =>
  node(id, type, {
    effect: { ...createNodeEffectConfig(type, id), enabled: true, ...more },
  });
const fader = (position: number) => node("x", "crossfade", { position });
/** `out` and `into` name the ports, where they aren't the only ones. */
const cable = (
  source: string,
  target: string,
  { into = "main", out = "main", ...more }: Record<string, unknown> = {}
) => ({
  id: `${source}:${String(out)}->${target}:${String(into)}`,
  source,
  sourceHandle: `out:audio:${String(out)}`,
  target,
  targetHandle: `in:audio:${String(into)}`,
  ...more,
});
const A = { into: "a" };
const B = { into: "b" };

const graphOf = (nodes: object[], edges: object[]): NodeGraph => {
  const read = migrateNodeGraph({
    edges,
    nodes: [...nodes, node("speakers", "speakers")],
    version: 3,
  });
  if (read.status !== "ok") {
    throw new Error("The patch of this test is broken");
  }
  return read.graph;
};
const planOf = (graph: NodeGraph) => {
  const plan = compile(graph);
  expect(plan.issues).toEqual([]);
  return plan;
};
const mixOf = (
  graph: NodeGraph,
  before?: NodeMix,
  overlays: Overlay[] = []
): NodeMix =>
  nodeMixOf(
    {
      down: new Set(),
      held: new Set(),
      masterVolume: 1,
      overlays,
      plan: planOf(graph),
      queues: new Map(),
      speakers: SPEAKERS,
    },
    before
  );
/** How loud a channel is at the main speaker, over every way there. */
const heard = (mix: NodeMix, from: string): number =>
  from === "main"
    ? 1
    : Object.entries(mix.channels[from]?.to ?? {}).reduce(
        (sum, [to, level]) => sum + level * heard(mix, to),
        0
      );
const dB = (level: number) => 20 * Math.log10(level);

/** Two stations on one Crossfade. */
const two = (position: number, a: object = {}, b: object = {}) =>
  graphOf(
    [station("one", a), station("two", b), fader(position)],
    [cable("one", "x", A), cable("two", "x", B), cable("x", "speakers")]
  );

describe("Crossfade", () => {
  test("opens B as it closes A, both 3 dB down halfway and never louder together", () => {
    expect(crossfadeGain("a", 0)).toBe(1);
    expect(crossfadeGain("b", 1)).toBe(1);
    expect(dB(crossfadeGain("a", 0.5))).toBeCloseTo(-3.01, 2);
    expect(dB(crossfadeGain("b", 0.5))).toBeCloseTo(-3.01, 2);
    expect(dB(crossfadeGain("b", 0))).toBeLessThan(-300);
    for (let step = 0; step <= 20; step += 1) {
      const a = crossfadeGain("a", step / 20);
      expect(a ** 2 + crossfadeGain("b", step / 20) ** 2).toBeCloseTo(1, 9);
      expect(a).toBeCloseTo(crossfadeGain("b", 1 - step / 20), 9);
    }
  });

  test.each([
    [0, 1, 0],
    [0.25, 0.9239, 0.3827],
    [0.5, Math.SQRT1_2, Math.SQRT1_2],
    [0.75, 0.3827, 0.9239],
    [1, 0, 1],
  ])("at %p its inputs are heard at %p and %p", (position, a, b) => {
    const mix = mixOf(two(position));
    expect(heard(mix, "n:one")).toBeCloseTo(a, 4);
    expect(heard(mix, "n:two")).toBeCloseTo(b, 4);
    // A closed side stays connected, or an echo there would lose its tail.
    expect(Object.keys(mix.channels["n:one"]?.to ?? {})).toEqual(["sum:x"]);
    expect(Object.keys(mix.channels["n:two"]?.to ?? {})).toEqual(["sum:x"]);
  });

  test("adds up several cables on one side, each at its own level", () => {
    const mix = mixOf(
      graphOf(
        [station("one"), station("more"), station("two"), fader(0.5)],
        [
          cable("one", "x", A),
          cable("more", "x", { ...A, gain: 0.5 }),
          cable("two", "x", B),
          cable("x", "speakers"),
        ]
      )
    );
    expect(heard(mix, "n:one")).toBeCloseTo(Math.SQRT1_2, 6);
    expect(heard(mix, "n:more")).toBeCloseTo(Math.SQRT1_2 / 2, 6);
    expect(heard(mix, "n:two")).toBeCloseTo(Math.SQRT1_2, 6);
  });

  test("leaves faders, mutes and solos to the sources", () => {
    const mix = mixOf(two(0.5, { muted: true, volume: 0.3 }));
    expect(mix.channels["n:one"]).toMatchObject({ muted: true, volume: 0.3 });
    const solo = { strip: { pan: 0, solo: true, trimDb: 0 } };
    const soloed = mixOf(two(0.5, solo));
    expect(heard(soloed, "n:one")).toBeCloseTo(Math.SQRT1_2, 6);
    expect(heard(soloed, "n:two")).toBeLessThan(1e-5);
  });

  test("a move changes only the channels that go into it", () => {
    const patch = (position: number) =>
      graphOf(
        [
          station("one"),
          station("two"),
          station("other"),
          fader(position),
          fx("echo", "Delay"),
        ],
        [
          cable("one", "x", A),
          cable("two", "x", B),
          cable("x", "echo"),
          cable("echo", "speakers"),
          cable("other", "speakers"),
        ]
      );
    const before = mixOf(patch(0.4));
    const after = mixOf(patch(0.6), before);
    const isNew = Object.keys(after.channels).filter(
      (id) => after.channels[id] !== before.channels[id]
    );
    expect(isNew).toEqual(["n:one", "n:two"]);
    expect(Object.keys(after.channels)).toEqual(Object.keys(before.channels));
  });

  test("a second cable leaves what is behind it as it is", () => {
    const patch = (edges: object[]) =>
      graphOf(
        [station("one"), station("two"), fader(0.5), fx("echo", "Delay")],
        [
          cable("one", "x", A),
          cable("x", "echo"),
          cable("echo", "speakers"),
          ...edges,
        ]
      );
    const one = mixOf(patch([]));
    const both = mixOf(patch([cable("two", "x", B)]), one);
    expect(one.channels["unit:x"]?.effects).toMatchObject([{ id: "echo" }]);
    expect(both.channels["unit:x"]).toBe(one.channels["unit:x"]);
    expect(both.channels["n:one"]).toBe(one.channels["n:one"]);
  });

  test("a Filter behind it stays there, also while only one side has a cable", () => {
    const mix = mixOf(
      graphOf(
        [station("one"), fader(0.25), node("cut", "filter")],
        [cable("one", "x", A), cable("x", "cut"), cable("cut", "speakers")]
      )
    );
    expect(mix.channels["n:one"]?.effects).toEqual([]);
    expect(mix.channels["sum:x"]?.to).toEqual({ "filter:cut": 1 });
    expect(mix.channels["filter:cut"]?.to).toEqual({ main: 1 });
  });

  test("a Filter, a key and another way out follow it", () => {
    const graph = graphOf(
      [
        station("one"),
        station("two"),
        fader(0.25),
        node("cut", "filter", { frequency: 300 }),
        fx("duck", "Compressor"),
      ],
      [
        cable("one", "x", A),
        cable("x", "cut"),
        cable("cut", "speakers"),
        cable("two", "duck"),
        cable("duck", "speakers"),
        {
          id: "key",
          source: "x",
          sourceHandle: "out:audio:main",
          target: "duck",
          targetHandle: "in:sidechain:key",
        },
      ]
    );
    const mix = mixOf(graph);
    expect(mix.channels["filter:cut"]?.effects).toMatchObject([
      { frequency: 300 },
    ]);
    const [heardBy] = mix.channels["n:two"]?.effects ?? [];
    const { channelId } = Reflect.get(heardBy ?? {}, "sidechain") as {
      channelId: string;
    };
    expect(mix.channels["sum:x"]?.to).toEqual({
      "filter:cut": 1,
      [channelId]: 1,
    });
  });

  test("blends a source with its own effects in one chain", () => {
    const plan = planOf(
      graphOf(
        [station("one"), fx("echo", "Delay"), fader(0.25)],
        [
          cable("one", "x", A),
          cable("one", "echo"),
          cable("echo", "x", B),
          cable("x", "speakers"),
        ]
      )
    );
    const [blend] = plan.lanes.get("one")?.effects ?? [];
    const { chains } = blend as unknown as {
      chains: { effects: unknown[]; gain: number }[];
    };
    expect(chains.map(({ effects }) => effects.length)).toEqual([0, 1]);
    expect(chains[0]?.gain).toBeCloseTo(0.9239, 4);
    expect(chains[1]?.gain).toBeCloseTo(0.3827, 4);
  });

  test.each([0, 0.5, 1])(
    "at %p all that a Split sends to a side goes through the fader, its dry signal too",
    (position) => {
      const mix = mixOf(
        graphOf(
          [
            station("one"),
            fx("split", "AudioEffectComposite", { dryWet: 0.5 }),
            fader(position),
          ],
          [
            cable("one", "split"),
            cable("split", "x", { ...A, out: "branch-1" }),
            cable("split", "x", { ...B, out: "branch-2" }),
            cable("x", "speakers"),
          ]
        )
      );
      const [first, second] = ["port:0:split", "port:1:split"].map((id) =>
        heard(mix, id)
      );
      expect(first).toBeCloseTo(0.5 * crossfadeGain("a", position), 4);
      expect(second).toBeCloseTo(0.5 * crossfadeGain("b", position), 4);
    }
  );

  /** One station through a Band Split, and each band's way into the Crossfade. */
  const banded = (
    position: number,
    sides: readonly { into: string }[],
    effect: object = {},
    more: { nodes?: object[]; edges?: object[] } = {}
  ) => {
    const bands = createPaletteNode("FrequencySplit", "bands", { x: 0, y: 0 });
    if (bands?.type !== "FrequencySplit") {
      throw new Error("Expected a Band Split");
    }
    return graphOf(
      [
        station("one"),
        {
          ...bands,
          data: { effect: { ...bands.data.effect, ...effect } },
        },
        fader(position),
        ...(more.nodes ?? []),
      ],
      [
        cable("one", "bands"),
        ...sides.map((side, index) =>
          cable("bands", "x", { ...side, out: `band-${index + 1}` })
        ),
        cable("x", "speakers"),
        ...(more.edges ?? []),
      ]
    );
  };
  const STATES = [
    ["on", {}],
    ["off", { enabled: false }],
    ["at half its Mix", { dryWet: 0.5 }],
    ["at no Mix", { dryWet: 0 }],
  ] as const;

  test.each(STATES)(
    "nothing of a Band Split %s passes a closed side, its dry signal neither",
    (_state, effect) => {
      for (const position of [0, 0.5, 1]) {
        const mix = mixOf(banded(position, [A, A, A], effect));
        // Past the whole container, where there is no way beside the fader.
        expect(mix.channels["n:one"]?.to).toEqual({
          "sum:x": Math.max(1e-6, crossfadeGain("a", position)),
        });
        const [bands, ...others] = mix.channels["n:one"]?.effects ?? [];
        expect(others).toEqual([]);
        expect(bands).toMatchObject({
          ...effect,
          chains: [{ gain: 1 }, { gain: 1 }, { gain: 1 }],
          type: "FrequencySplit",
        });
      }
    }
  );

  test.each(STATES)(
    "a Band Split %s on one side is what it is into a Merge",
    (_state, effect) => {
      const merged = graphOf(
        [
          ...banded(0, [], effect).nodes.filter(
            ({ type }) => type !== "crossfade" && type !== "speakers"
          ),
          fx("echo", "Delay"),
          node("x", "merge"),
        ],
        [
          cable("one", "bands"),
          cable("bands", "x", { out: "band-1" }),
          cable("bands", "echo", { out: "band-2" }),
          cable("echo", "x"),
          cable("bands", "x", { out: "band-3" }),
          cable("x", "speakers"),
        ]
      );
      const faded = banded(0.5, [A], effect, {
        edges: [
          cable("bands", "echo", { out: "band-2" }),
          cable("echo", "x", A),
          cable("bands", "x", { ...A, out: "band-3" }),
        ],
        nodes: [fx("echo", "Delay")],
      });
      expect(mixOf(faded).channels["n:one"]?.effects).toEqual(
        mixOf(merged).channels["n:one"]?.effects ?? []
      );
      expect(heard(mixOf(faded), "n:one")).toBeCloseTo(Math.SQRT1_2, 6);
    }
  );

  test("a modulator opens the closed side of a Band Split that is off", () => {
    const graph = banded(1, [A, A, A], { enabled: false });
    const bindings = bindParam(graph, "x", "position", planOf(graph));
    expect(bindings.map(({ kind }) => kind)).toEqual(["a"]);
    const moved = bindings.map((binding) => ({
      target: binding.target,
      value: mapParamValue(binding, 0),
    }));
    expect(heard(mixOf(graph, undefined, moved), "n:one")).toBeCloseTo(1, 6);
  });

  test("a Band Split beside other sources closes with its own side", () => {
    const mix = mixOf(
      banded(
        1,
        [A, A, A],
        { enabled: false },
        {
          edges: [cable("two", "x", B)],
          nodes: [station("two")],
        }
      )
    );
    expect(heard(mix, "n:one")).toBeLessThan(1e-5);
    expect(heard(mix, "n:two")).toBe(1);
  });

  test("a Band Split inside a blend keeps to its side, and the rest to its own", () => {
    // The station itself on B, its bands on A: all of it in one chain.
    const plan = planOf(
      banded(
        0.25,
        [A, A, A],
        { dryWet: 0.5 },
        { edges: [cable("one", "x", B)] }
      )
    );
    const [blend] = plan.lanes.get("one")?.effects ?? [];
    const { chains } = blend as unknown as {
      chains: { effects: { chains: { gain: number }[] }[]; gain: number }[];
    };
    const [bands, plain] = chains;
    expect(bands?.gain).toBeCloseTo(0.9239, 4);
    expect(bands?.effects[0]?.chains.map(({ gain }) => gain)).toEqual([
      1, 1, 1,
    ]);
    expect(plain?.effects).toEqual([]);
    expect(plain?.gain).toBeCloseTo(0.3827, 4);
  });

  test("ways that part again inside a Band Split go through the fader once", () => {
    const mix = mixOf(
      banded(
        0.5,
        [],
        {},
        {
          edges: [
            cable("bands", "echo", { out: "band-1" }),
            cable("echo", "x", A),
            cable("echo", "room"),
            cable("room", "x", A),
            cable("bands", "x", { ...A, out: "band-2" }),
          ],
          nodes: [fx("echo", "Delay"), fx("room", "Reverb")],
        }
      )
    );
    expect(heard(mix, "n:one")).toBeCloseTo(Math.SQRT1_2, 6);
    const gains: number[] = [];
    JSON.stringify(mix.channels["n:one"]?.effects, (key, value: unknown) => {
      if (key === "gain") {
        gains.push(Number(value));
      }
      return value;
    });
    expect(gains.length).toBeGreaterThan(4);
    expect(new Set(gains)).toEqual(new Set([1]));
  });

  test.each([0, 0.5, 1])(
    "at %p a Band Split on both sides is refused, as any that parts",
    (position) => {
      for (const [, effect] of STATES) {
        const { cables, issues } = compile(banded(position, [A, B, B], effect));
        expect(issues.map(({ id, message }) => [id, message])).toEqual([
          ["bands", "Band Split branches must meet again"],
        ]);
        expect([...cables.values()].filter(({ to }) => to.id === "x")).toEqual(
          []
        );
      }
    }
  );

  test.each([0, 0.5, 1])(
    "at %p a Split with all its branches on one side goes through the fader whole",
    (position) => {
      const mix = mixOf(
        graphOf(
          [
            station("one"),
            fx("split", "AudioEffectComposite", { dryWet: 0.5 }),
            fader(position),
          ],
          [
            cable("one", "split"),
            cable("split", "x", { ...B, out: "branch-1" }),
            cable("split", "x", { ...B, out: "branch-2" }),
            cable("x", "speakers"),
          ]
        )
      );
      expect(mix.channels["n:one"]?.effects).toMatchObject([
        { chains: [{ gain: 0.5 }, { gain: 0.5 }], dryWet: 0.5 },
      ]);
      expect(heard(mix, "n:one")).toBeCloseTo(crossfadeGain("b", position), 4);
    }
  );
});

describe("a modulator on Position", () => {
  test.each([0, 0.3, 1])("moves both sides from %p", (from) => {
    const graph = two(from);
    const bindings = bindParam(graph, "x", "position", planOf(graph));
    expect(bindings.map(({ kind }) => kind)).toEqual(["a", "b"]);
    for (const to of [0, 0.5, 0.8, 1]) {
      const moved = mixOf(
        graph,
        undefined,
        bindings.map((binding) => ({
          target: binding.target,
          value: mapParamValue(binding, to),
        }))
      );
      expect(heard(moved, "n:one")).toBeCloseTo(crossfadeGain("a", to), 4);
      expect(heard(moved, "n:two")).toBeCloseTo(crossfadeGain("b", to), 4);
    }
  });
});

test("a modulator on a Gain in front of a Crossfade moves that side alone", () => {
  const graph = graphOf(
    [
      station("one"),
      station("two"),
      node("quiet", "gain", { gainDb: -6 }),
      fader(0.5),
    ],
    [
      cable("one", "quiet"),
      cable("quiet", "x", A),
      cable("two", "x", B),
      cable("x", "speakers"),
    ]
  );
  const [binding, ...others] = bindParam(
    graph,
    "quiet",
    "gainDb",
    planOf(graph)
  );
  expect(others).toEqual([]);
  expect(binding && mapParamValue(binding, 0)).toBeCloseTo(Math.SQRT1_2, 6);
});

describe("a patch with a Crossfade", () => {
  const readData = (data: unknown) => {
    const read = migrateNodeGraph({
      edges: [],
      nodes: [
        { ...node("x", "crossfade"), data },
        node("speakers", "speakers"),
      ],
      version: 3,
    });
    return read.status === "ok" ? read.graph.nodes[0]?.data : read;
  };

  test("keeps where the fader is", () => {
    const graph = setNativeParams(two(0.5), "x", { position: 0.2 });
    const back = migrateNodeGraph(recordOf(JSON.stringify(graph)));
    expect(back).toEqual({ graph, status: "ok" });
    expect(readData({ position: 0.2 })).toEqual({ position: 0.2 });
  });

  test("begins in the middle, and stays between A and B", () => {
    expect(createPaletteNode("crossfade", "x", { x: 0, y: 0 })?.data).toEqual({
      position: 0.5,
    });
    expect(readData(undefined)).toEqual({ position: 0.5 });
    expect(readData({ position: 7 })).toEqual({ position: 1 });
  });

  test("a cable let go on it takes the free side", () => {
    const from = (id: string) =>
      ({ handle: "out:audio:main", node: id, type: "source" }) as const;
    const drop = (edges: object[]) =>
      autoConnection(
        graphOf(
          [station("one"), station("two"), station("three"), fader(0.5)],
          edges
        ),
        from("three"),
        "x"
      )?.targetHandle;
    expect(drop([])).toBe("in:audio:a");
    expect(drop([cable("one", "x", A)])).toBe("in:audio:b");
    expect(drop([cable("one", "x", B)])).toBe("in:audio:a");
    expect(drop([cable("one", "x", A), cable("two", "x", B)])).toBeUndefined();
  });

  test("the bands of a Band Split that are let go on it stay on one side", () => {
    const bands = createPaletteNode("FrequencySplit", "bands", { x: 0, y: 0 });
    const drop = (edges: object[]) =>
      autoConnection(
        graphOf([bands ?? {}, station("one"), fader(0.5)], edges),
        { handle: "out:audio:band-2", node: "bands", type: "source" },
        "x"
      )?.targetHandle;
    const first = cable("bands", "x", { ...A, out: "band-1" });
    expect(drop([first])).toBe("in:audio:a");
    expect(drop([cable("one", "x", A)])).toBe("in:audio:b");
    expect(drop([first, cable("one", "x", B)])).toBe("in:audio:a");
  });

  test("goes into a cable on A, and out again as it was", () => {
    const loose = graphOf(
      [station("one"), fader(0.5)],
      [cable("one", "speakers")]
    );
    const [plain] = loose.edges;
    const into = insertNodeOnEdge(loose, "x", plain?.id ?? "");
    expect(
      into.ok && into.graph.edges.map((edge) => edge.targetHandle)
    ).toEqual(["in:audio:a", "in:audio:main"]);
    const out = into.ok && removeNodesHealed(into.graph, ["x"]);
    expect(out && out.ok && out.graph.edges).toEqual(loose.edges);
  });

  test("leaves both sources playing when it goes", () => {
    const gone = removeNodesHealed(two(0), ["x"]);
    const mix = gone.ok ? mixOf(gone.graph) : undefined;
    expect(mix?.channels["n:one"]?.to).toEqual({ main: 1 });
    expect(mix?.channels["n:two"]?.to).toEqual({ main: 1 });
  });
});
