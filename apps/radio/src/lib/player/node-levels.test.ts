import { describe, expect, test } from "bun:test";

import type { Channel, MixEffect } from "@avoid.quest/media/player";
import { Mixing, StereoMatrix } from "@opendaw/lib-dsp";
import { Effect, Scope } from "effect";

import type { EffectChainConfig } from "@/lib/audio/effects/types";
import {
  OfflineGraph,
  OfflineNode,
  residualDb,
  testProgram,
} from "@/lib/audio/routing/offline-graph";
import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";
import { compile } from "@/lib/node-graph/compile";
import { nodeGraphSchema } from "@/lib/node-graph/schema";
import type { NodeGraphInput } from "@/lib/node-graph/schema";
import { instanceOf, standIn } from "@/lib/test-values";

import { nodeEffects } from "./node-effects";
import { channelOf, nodeMixOf } from "./node-mix";

type NodeInput = NodeGraphInput["nodes"][number];
type EdgeInput = NodeGraphInput["edges"][number];

const FRAMES = 9600;
const TAIL = 4800;
const position = { x: 0, y: 0 };

function cable(
  source: string,
  target: string,
  extra: Partial<EdgeInput> & { from?: string } = {}
): EdgeInput {
  const { from = "main", ...rest } = extra;
  return {
    id: `${source}->${target}`,
    source,
    sourceHandle: `out:audio:${from}`,
    target,
    targetHandle: "in:audio:main",
    ...rest,
  };
}

function nodes(splitNode: NodeInput): NodeInput[] {
  return [
    {
      data: {
        radio: { id: "a", name: "a", streamUrl: "https://example.com/a" },
      },
      id: "a",
      position,
      type: "station",
    },
    splitNode,
    { data: {}, id: "follower", position, type: "follower" },
    { data: {}, id: "merge", position, type: "merge" },
    {
      data: {
        effect: {
          ...createNodeEffectConfig("Compressor", "fx"),
          enabled: true,
        },
      },
      id: "fx",
      position,
      type: "Compressor",
    } as NodeInput,
    {
      data: {
        effect: { ...createNodeEffectConfig("Gate", "gate"), enabled: true },
      },
      id: "gate",
      position,
      type: "Gate",
    } as NodeInput,
    { data: { deviceId: "usb" }, id: "desk", position, type: "deviceOut" },
    { data: {}, id: "speakers", position, type: "speakers" },
  ];
}

/**
 * Plays station a through `split` into the patch, as the player is given it, and renders what each
 * output takes. The cables' own effects are the real ones. Any other is `fx` sample by sample, a
 * straight wire unless a test says, so what reaches an output is the split's port as the chain hears it.
 */
function play(
  splitNode: NodeInput,
  edges: EdgeInput[],
  fx: (sample: number) => number = (sample) => sample
) {
  const plan = compile(
    nodeGraphSchema.parse({ edges, nodes: nodes(splitNode), version: 3 })
  );
  expect(plan.issues).toEqual([]);
  const { channels } = nodeMixOf({
    down: new Set(),
    held: new Set(),
    masterVolume: 1,
    overlays: [],
    plan,
    queues: new Map(),
    speakers: {
      cueDelayMs: 0,
      cueOutputId: null,
      mainDelayMs: 0,
      mainOutputId: "default",
    },
  });
  const graph = new OfflineGraph();
  const context = standIn<AudioContext>(graph);
  const cables = Effect.runSync(
    nodeEffects
      .open({
        context,
        onChange: () => undefined,
        onError: () => undefined,
        sound: () => undefined,
      })
      .pipe(Scope.provide(Scope.makeUnsafe()))
  );
  const inputs = new Map<string, OfflineNode>();
  const inputOf = (id: string): OfflineNode => {
    const known = inputs.get(id) ?? graph.createGain();
    inputs.set(id, known);
    return known;
  };
  const through = (from: OfflineNode, effect: MixEffect): OfflineNode => {
    if (!nodeEffects.controls(effect)) {
      const node = new OfflineNode(graph, ([signal = []]) => [
        signal.map((channel) => channel.map(fx)),
      ]);
      from.connect(node);
      return node;
    }
    const insert = Effect.runSync(
      cables.insert.pipe(Scope.provide(Scope.makeUnsafe()))
    );
    insert.set({ effects: [effect], tempo: 120, wet: 1 });
    from.connect(instanceOf(OfflineNode, insert.input));
    return instanceOf(OfflineNode, insert.output);
  };
  const strip = (id: string, channel: Channel<unknown>): void => {
    // No test here has a pan, a cue or a filter of its own.
    expect(channel).not.toHaveProperty("filter");
    let node = inputOf(id);
    for (const effect of channel.effects ?? []) {
      node = through(node, effect);
    }
    for (const [to, level] of Object.entries(channel.to ?? {})) {
      const send = graph.createGain();
      send.gain.value = channel.muted ? 0 : level * (channel.volume ?? 1);
      node.connect(send);
      send.connect(inputOf(to));
    }
  };
  for (const [id, channel] of Object.entries(channels)) {
    strip(id, channel);
  }
  const [left, right] = testProgram(FRAMES);
  graph.createSource(left, right).connect(inputOf("n:a"));
  const render = (id: string) => graph.render(inputOf(id), FRAMES);
  const outputs = {
    desk: channelOf({ id: "desk", kind: "sink" }),
    speakers: "main",
  };
  return {
    /** What the follower measures, or null while no cable leads to it. */
    follower: () => {
      const point = [...plan.modules.values()].find(
        ({ id }) => id === "follower"
      );
      return point ? render(channelOf(point)) : null;
    },
    input: [left, right],
    /** What an effect listens to. */
    key: (effectId: string) => {
      const [effect] = [...plan.units.values(), ...plan.lanes.values()]
        .flatMap(({ effects }) => effects)
        .filter(({ id }) => id === effectId);
      const channelId = effect?.sidechain?.channelId;
      if (channelId === undefined || !channels[channelId]) {
        throw new Error(`No key for ${effectId}`);
      }
      return render(channelId);
    },
    output: (sink: keyof typeof outputs) => render(outputs[sink]),
    sum: () => {
      const all = graph.createGain();
      for (const id of Object.values(outputs)) {
        inputOf(id).connect(all);
      }
      return graph.render(all, FRAMES);
    },
  };
}

function split(
  type: "AudioEffectComposite" | "FrequencySplit" | "StereoComposite",
  overrides: Record<string, unknown> = {},
  chains: (chain: EffectChainConfig, index: number) => EffectChainConfig = (
    chain
  ) => chain
): NodeInput {
  const base = createNodeEffectConfig(type, "split");
  return {
    data: {
      effect: {
        ...base,
        enabled: true,
        ...overrides,
        chains: base.chains.map(chains),
      },
    },
    id: "split",
    position,
    type,
  };
}

/** The input through one open branch: its gain and its balance. */
function branch(input: Float32Array[], gain: number, pan: number) {
  const [toLeft, toRight] = StereoMatrix.panningToGains(pan, Mixing.Linear);
  return input.map((channel, side) =>
    channel.map((x) => x * gain * (side === 0 ? toLeft : toRight))
  );
}

const SILENCE = [new Float32Array(FRAMES), new Float32Array(FRAMES)];

describe("Splits whose branches go different places", () => {
  const twoWays = (
    cables: { fx?: Partial<EdgeInput>; desk?: Partial<EdgeInput> } = {}
  ) => [
    cable("a", "split"),
    cable("split", "fx", { from: "branch-1", ...cables.fx }),
    cable("fx", "speakers"),
    cable("split", "desk", { from: "branch-2", ...cables.desk }),
  ];
  const shaped = (chain: EffectChainConfig, index: number) => ({
    ...chain,
    gain: index === 0 ? 0.5 : 1,
    pan: index === 0 ? -0.5 : 0.5,
  });

  test("each branch keeps its gain and pan, with FX on it or not", () => {
    const played = play(
      split("AudioEffectComposite", { dryWet: 1 }, shaped),
      twoWays()
    );

    // Branch 1 runs through the FX unit to Speakers; branch 2 is FX-free.
    expect(
      residualDb(
        played.output("speakers"),
        branch(played.input, 0.5, -0.5),
        TAIL
      )
    ).toBeLessThan(-90);
    expect(
      residualDb(played.output("desk"), branch(played.input, 1, 0.5), TAIL)
    ).toBeLessThan(-90);
  });

  test("a cable's gain acts before the FX and after it", () => {
    const before = play(
      split("AudioEffectComposite", { dryWet: 1 }, shaped),
      twoWays({ fx: { gain: 0.5 } })
    );
    expect(
      residualDb(
        before.output("speakers"),
        branch(before.input, 0.25, -0.5),
        TAIL
      )
    ).toBeLessThan(-90);
    const after = play(split("AudioEffectComposite", { dryWet: 1 }, shaped), [
      ...twoWays().filter((edge) => edge.id !== "fx->speakers"),
      cable("fx", "speakers", { gain: 0.5 }),
    ]);
    expect(
      residualDb(
        after.output("speakers"),
        branch(after.input, 0.25, -0.5),
        TAIL
      )
    ).toBeLessThan(-90);
  });

  test("a muted branch, and one a solo leaves out, go silent with FX or not", () => {
    const muted = play(
      split("AudioEffectComposite", { dryWet: 1 }, (chain, index) => ({
        ...shaped(chain, index),
        muted: index === 0,
      })),
      twoWays()
    );
    expect(residualDb(muted.output("speakers"), SILENCE, TAIL)).toBeLessThan(
      -90
    );
    expect(
      residualDb(muted.output("desk"), branch(muted.input, 1, 0.5), TAIL)
    ).toBeLessThan(-90);

    // A cable's solo joins the configured ones: branch 2 alone plays.
    const soloed = play(
      split("AudioEffectComposite", { dryWet: 1 }, shaped),
      twoWays({ desk: { solo: true } })
    );
    expect(residualDb(soloed.output("speakers"), SILENCE, TAIL)).toBeLessThan(
      -90
    );
    expect(
      residualDb(soloed.output("desk"), branch(soloed.input, 1, 0.5), TAIL)
    ).toBeLessThan(-90);
  });

  test("a configured solo and a cable's solo both play; the rest go silent", () => {
    const played = play(
      split("AudioEffectComposite", { dryWet: 1 }, (chain, index) => ({
        ...shaped(chain, index),
        solo: index === 0,
      })),
      [
        ...twoWays({ desk: { solo: true } }),
        { ...cable("split", "speakers", { from: "branch-3" }), id: "third" },
      ]
    );
    // Branch 1 through the FX, soloed in the Split; branch 2 by its cable.
    expect(
      residualDb(
        played.output("speakers"),
        branch(played.input, 0.5, -0.5),
        TAIL
      )
    ).toBeLessThan(-90);
    expect(
      residualDb(played.output("desk"), branch(played.input, 1, 0.5), TAIL)
    ).toBeLessThan(-90);
  });

  test("a branch's gain acts after its FX, its cable's before; their pans add after", () => {
    // A level-dependent effect: it clips at 0.2.
    const clip = (sample: number) => Math.max(-0.2, Math.min(0.2, sample));
    const played = play(
      split("AudioEffectComposite", { dryWet: 1 }, shaped),
      twoWays({ desk: { pan: -0.5 }, fx: { gain: 2, pan: 0.75 } }),
      clip
    );
    const into = played.input.map((channel) => channel.map((x) => clip(2 * x)));
    expect(
      residualDb(played.output("speakers"), branch(into, 0.5, 0.25), TAIL)
    ).toBeLessThan(-90);
    // Without FX too: a pan that cancels its chain's leaves it centred.
    expect(residualDb(played.output("desk"), played.input, TAIL)).toBeLessThan(
      -90
    );
  });

  test("signal trim reaches both paths, wet input trim precedes FX, and dry bypasses them", () => {
    const clip = (sample: number) => Math.max(-0.2, Math.min(0.2, sample));
    const played = play(
      split(
        "AudioEffectComposite",
        {
          dryWet: 0.25,
          inputGain: 2,
          outputGain: 3,
          signalGain: 0.5,
        },
        shaped
      ),
      twoWays({ fx: { gain: 0.5, pan: 0.5 } }),
      clip
    );
    const into = branch(played.input, 0.5 * 2 * 0.5, 0);
    const wet = branch(
      into.map((channel) => channel.map(clip)),
      0.25 * 3 * 0.5,
      0
    );
    const expected = played.input.map((channel, side) =>
      channel.map(
        (sample, frame) =>
          sample * 0.5 * (1 - 0.25) * 0.5 * 3 + (wet[side]?.[frame] ?? 0)
      )
    );
    expect(residualDb(played.output("speakers"), expected, TAIL)).toBeLessThan(
      -90
    );
  });

  test.each([0, 0.5, 1])(
    "a zero signal trim silences dry and wet at mix %p",
    (dryWet) => {
      const played = play(
        split("AudioEffectComposite", { dryWet, signalGain: 0 }, shaped),
        twoWays()
      );
      expect(residualDb(played.sum(), SILENCE, TAIL)).toBeLessThan(-90);
    }
  );

  test("muting a branch silences output generated by its FX", () => {
    const played = play(
      split("AudioEffectComposite", { dryWet: 1 }, (chain, index) => ({
        ...shaped(chain, index),
        muted: index === 0,
      })),
      twoWays(),
      (sample) => sample + 0.1
    );
    expect(residualDb(played.output("speakers"), SILENCE, TAIL)).toBeLessThan(
      -90
    );
  });

  test("cables on one port keep their own pan and solo", () => {
    const cables = (solo: boolean) => [
      cable("a", "split"),
      cable("split", "speakers", { from: "branch-1", pan: -1 }),
      cable("split", "desk", { from: "branch-1", pan: 1, solo }),
    ];
    const both = play(
      split("AudioEffectComposite", { dryWet: 1 }, shaped),
      cables(false)
    );
    // Each cable's pan adds to the chain's.
    const panned = (pan: number) =>
      branch(both.input, 0.5, Math.max(-1, pan - 0.5));
    expect(residualDb(both.output("speakers"), panned(-1), TAIL)).toBeLessThan(
      -90
    );
    expect(residualDb(both.output("desk"), panned(1), TAIL)).toBeLessThan(-90);

    // The soloed cable leaves its sibling out.
    const soloed = play(
      split("AudioEffectComposite", { dryWet: 1 }, shaped),
      cables(true)
    );
    expect(residualDb(soloed.output("speakers"), SILENCE, TAIL)).toBeLessThan(
      -90
    );
    expect(residualDb(soloed.output("desk"), panned(1), TAIL)).toBeLessThan(
      -90
    );
  });

  test.each([0, 0.5, 1])(
    "a follower on a Split port hears the same branch mix as its sidechain at mix %p",
    (dryWet) => {
      const played = play(
        split(
          "AudioEffectComposite",
          { dryWet, inputGain: 0.5, outputGain: 2 },
          shaped
        ),
        [
          ...twoWays(),
          cable("split", "follower", { from: "branch-2", gain: 0.25 }),
          {
            ...cable("split", "fx", { from: "branch-2", gain: 0.25 }),
            id: "key",
            targetHandle: "in:sidechain:key",
          },
        ]
      );
      const expected = played.input.map((channel, side) => {
        const wet = branch(played.input, 0.5 * 0.25 * 2 * dryWet, 0.5);
        return channel.map(
          (sample, frame) =>
            sample * 0.5 * (1 - dryWet) * 2 * 0.25 + (wet[side]?.[frame] ?? 0)
        );
      });
      expect(residualDb(played.follower() ?? [], expected, TAIL)).toBeLessThan(
        -90
      );
      expect(residualDb(played.key("fx"), expected, TAIL)).toBeLessThan(-90);
    }
  );

  test("a follower can tap a Split with one audible branch", () => {
    const played = play(
      split("AudioEffectComposite", { dryWet: 0.5 }, (chain) => ({
        ...chain,
        gain: 1,
      })),
      [
        cable("a", "split"),
        cable("split", "speakers", { from: "branch-1" }),
        cable("split", "follower", { from: "branch-1", gain: 0.25 }),
      ]
    );
    const expected = played.input.map((channel) =>
      channel.map((sample) => sample * 0.25)
    );
    expect(residualDb(played.follower() ?? [], expected, TAIL)).toBeLessThan(
      -90
    );
    expect(
      residualDb(played.output("speakers"), played.input, TAIL)
    ).toBeLessThan(-90);
  });

  test("a follower inside rejoined Split branches keeps the Merge sum intact", () => {
    const played = play(
      split("AudioEffectComposite", { dryWet: 0.5 }, shaped),
      [
        cable("a", "split"),
        cable("split", "fx", { from: "branch-1" }),
        cable("fx", "merge"),
        cable("fx", "follower"),
        cable("split", "merge", { from: "branch-2" }),
        cable("merge", "speakers"),
      ],
      (sample) => sample * 0.25
    );
    const wetFirst = branch(played.input, 0.5 * 0.5 * 0.25, -0.5);
    const wetSecond = branch(played.input, 0.5, 0.5);
    const expectedTap = played.input.map((channel, side) =>
      channel.map((sample, frame) => sample * 0.25 + wetFirst[side][frame])
    );
    const expectedSum = played.input.map((channel, side) =>
      channel.map(
        (sample, frame) =>
          sample * 0.5 + wetFirst[side][frame] + wetSecond[side][frame]
      )
    );
    expect(residualDb(played.follower() ?? [], expectedTap, TAIL)).toBeLessThan(
      -90
    );
    expect(
      residualDb(played.output("speakers"), expectedSum, TAIL)
    ).toBeLessThan(-90);
  });

  test("a follower on rejoined Stereo Split hears only its selected side", () => {
    const played = play(
      split("StereoComposite", { dryWet: 1 }, (chain) => ({
        ...chain,
        gain: 1,
      })),
      [
        cable("a", "split"),
        cable("split", "merge", { from: "left", id: "left" }),
        cable("split", "merge", { from: "right", id: "right" }),
        cable("merge", "speakers"),
        cable("split", "follower", { from: "left" }),
      ]
    );
    expect(
      residualDb(played.follower() ?? [], [played.input[0], SILENCE[1]], TAIL)
    ).toBeLessThan(-90);
    expect(
      residualDb(played.output("speakers"), played.input, TAIL)
    ).toBeLessThan(-90);
  });

  test("muting a follower cable silences both halves of a mixed branch", () => {
    const played = play(
      split("AudioEffectComposite", { dryWet: 0.5 }, shaped),
      [
        ...twoWays(),
        cable("split", "follower", { from: "branch-2", muted: true }),
      ]
    );
    expect(
      residualDb(played.follower() ?? SILENCE, SILENCE, TAIL)
    ).toBeLessThan(-90);
  });

  test("a port used only by a follower does not steal an audible branch's dry share", () => {
    const played = play(split("AudioEffectComposite", { dryWet: 0.5 }), [
      ...twoWays(),
      cable("split", "follower", { from: "branch-3" }),
    ]);
    const gain =
      createNodeEffectConfig("AudioEffectComposite", "split").chains[0]?.gain ??
      1;
    const expected = played.input.map((channel) =>
      channel.map((sample) => sample * (0.25 + 0.5 * gain))
    );
    expect(residualDb(played.output("desk"), expected, TAIL)).toBeLessThan(-90);
    expect(
      residualDb(
        played.follower() ?? [],
        branch(played.input, 0.5 * gain, 0),
        TAIL
      )
    ).toBeLessThan(-90);
  });

  test("a follower after branch FX hears the branch exit, and nothing once its cable goes", () => {
    const wires = [...twoWays(), cable("fx", "follower")];
    const at = (edges: EdgeInput[]) =>
      play(
        split("AudioEffectComposite", { dryWet: 0.5 }, shaped),
        edges,
        (sample) => sample * 0.25
      );
    const played = at(wires);
    expect(
      residualDb(played.follower() ?? [], played.output("speakers"), TAIL)
    ).toBeLessThan(-90);
    expect(at(twoWays()).follower()).toBeNull();
  });

  test("a follower after Merge hears the summed branches without changing the audible mix", () => {
    const played = play(
      split("AudioEffectComposite", { dryWet: 0.5 }, shaped),
      [
        cable("a", "split"),
        cable("split", "fx", { from: "branch-1" }),
        cable("fx", "merge"),
        cable("split", "merge", { from: "branch-2" }),
        cable("merge", "speakers"),
        cable("merge", "follower"),
      ]
    );
    expect(
      residualDb(played.follower() ?? [], played.output("speakers"), TAIL)
    ).toBeLessThan(-90);
  });

  test("a key from a Split port hears its mixed branch controls and its cable level", () => {
    const played = play(
      split(
        "AudioEffectComposite",
        { dryWet: 0.5, inputGain: 0.5, outputGain: 2 },
        shaped
      ),
      [
        ...twoWays({ desk: { solo: true } }),
        {
          ...cable("split", "fx", { from: "branch-2", gain: 0.25 }),
          id: "key",
          targetHandle: "in:sidechain:key",
        },
      ]
    );
    const wet = branch(played.input, 0.5 * 0.5 * 2 * 0.25, 0.5);
    const expected = played.input.map((channel, side) =>
      channel.map(
        (sample, frame) =>
          sample * 0.5 * 0.5 * 2 * 0.25 + (wet[side]?.[frame] ?? 0)
      )
    );
    expect(residualDb(played.key("fx"), expected, TAIL)).toBeLessThan(-90);
  });

  test("a key after branch FX hears its exit controls and dry mix", () => {
    const played = play(
      split("AudioEffectComposite", { dryWet: 0.5 }, shaped),
      [
        ...twoWays(),
        cable("a", "gate"),
        cable("gate", "desk"),
        {
          ...cable("fx", "gate", { gain: 0.25 }),
          id: "key",
          targetHandle: "in:sidechain:key",
        },
      ]
    );
    // A steady signal isolates level and balance from key alignment delay.
    played.input[0]?.fill(0.4);
    played.input[1]?.fill(-0.2);
    const wet = branch(played.input, 0.5 * 0.5 * 0.25, -0.5);
    const expected = played.input.map((channel, side) =>
      channel.map(
        (sample, frame) => sample * 0.5 * 0.5 * 0.25 + (wet[side]?.[frame] ?? 0)
      )
    );
    expect(residualDb(played.key("gate"), expected, TAIL)).toBeLessThan(-90);
  });

  test("a key from a port that only keys hears that port's branch", () => {
    const played = play(
      split("StereoComposite", { dryWet: 1 }, (chain) => ({
        ...chain,
        gain: 0.5,
      })),
      [
        cable("a", "split"),
        cable("a", "gate"),
        cable("gate", "speakers"),
        {
          ...cable("split", "gate", { from: "left" }),
          id: "key",
          targetHandle: "in:sidechain:key",
        },
      ]
    );
    const [left = new Float32Array(FRAMES)] = played.input;
    expect(
      residualDb(
        played.key("gate"),
        [left.map((sample) => sample * 0.5), new Float32Array(FRAMES)],
        TAIL
      )
    ).toBeLessThan(-90);
  });

  test("a port that only keys takes no share of the dry signal", () => {
    const played = play(split("AudioEffectComposite", { dryWet: 0.5 }), [
      ...twoWays(),
      cable("a", "gate"),
      cable("gate", "speakers"),
      {
        ...cable("split", "gate", { from: "branch-3" }),
        id: "key",
        targetHandle: "in:sidechain:key",
      },
    ]);
    const gain =
      createNodeEffectConfig("AudioEffectComposite", "split").chains[0]?.gain ??
      1;
    // The desk's branch takes half the dry signal, as the fx branch does.
    const desk = played.input.map((channel) =>
      channel.map((sample) => sample * (0.5 * 0.5 + 0.5 * gain))
    );
    expect(residualDb(played.output("desk"), desk, TAIL)).toBeLessThan(-90);
    expect(
      residualDb(played.key("gate"), branch(played.input, 0.5 * gain, 0), TAIL)
    ).toBeLessThan(-90);
  });

  test.each([0, 0.5, 1])(
    "the branches together sum to the rejoined Split's output at mix %p",
    (dryWet) => {
      const played = play(
        split(
          "AudioEffectComposite",
          { dryWet, inputGain: 0.5, outputGain: 2 },
          shaped
        ),
        twoWays()
      );
      const wet = [
        branch(played.input, 0.5, -0.5),
        branch(played.input, 1, 0.5),
      ];
      const rejoined = played.input.map((channel, side) =>
        channel.map(
          (x, frame) =>
            2 *
            ((1 - dryWet) * x +
              dryWet *
                0.5 *
                ((wet[0][side]?.[frame] ?? 0) + (wet[1][side]?.[frame] ?? 0)))
        )
      );
      expect(residualDb(played.sum(), rejoined, TAIL)).toBeLessThan(-60);
    }
  );

  test("a bypassed Split keeps the level it came in at", () => {
    const played = play(
      split("AudioEffectComposite", { enabled: false, outputGain: 3 }, shaped),
      twoWays()
    );
    expect(residualDb(played.sum(), played.input, TAIL)).toBeLessThan(-60);
  });
});
