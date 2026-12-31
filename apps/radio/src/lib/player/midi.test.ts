import { describe, expect, test } from "bun:test";

import { openDaw } from "@avoid.quest/media/opendaw";
import {
  controlsOf,
  edit,
  set,
  travelOf,
  turn,
} from "@avoid.quest/media/player";
import type { Act, Address, ValueAt } from "@avoid.quest/media/player";

import type { EffectConfig } from "@/lib/audio";
import { offEffect } from "@/lib/audio/effects/effects.fixture";
import { changeEffectTree } from "@/lib/channel-effects";
import type { ChannelEffectsChange } from "@/lib/channel-effects";
import type { DjDeckChange } from "@/lib/dj-deck";
import { createEffectMidiActions } from "@/lib/midi/effect-actions.fixture";
import type { EffectChangeFactory } from "@/lib/midi/effect-actions.fixture";
import { MIDI_PRESETS } from "@/lib/midi/presets";
import type { MidiAction } from "@/lib/midi/types";

import { midiActionsOf } from "./midi";
import { effectsOf } from "./mix";
import type { DjMix } from "./mix";

const split = {
  ...offEffect("AudioEffectComposite", "split", 1),
} as Extract<EffectConfig, { type: "AudioEffectComposite" }>;
const inner = offEffect("Revamp", "inner", 0);
const TREE: EffectConfig[] = [
  offEffect("Compressor", "comp", 0),
  {
    ...split,
    chains: split.chains.map((chain, index) =>
      index === 0 ? { ...chain, effects: [inner] } : chain
    ),
  },
  offEffect("Waveshaper", "shaper", 2),
  offEffect("PitchShifter", "pitch", 3),
  // It has a volume of its own, in dB.
  offEffect("StereoTool", "stereo", 4),
];

function openDesk(cue: string | null = "phones") {
  let mix: DjMix = {
    channels: { "deck-a": { effects: TREE }, "deck-b": {}, room: {} },
    outputs: { cue: { deviceId: cue } },
  };
  const pressed: string[] = [];
  const player = {
    controls: (id?: string) => controlsOf(mix, id, [openDaw]),
    get mix() {
      return mix;
    },
    set: <A extends Address>(address: A, value: ValueAt<A>) => {
      mix = set(mix, address, value, [openDaw]);
    },
    travel: (address: Act | Address) => travelOf(mix, address, [openDaw]),
    turn: (address: Act | Address, travel?: number) => {
      pressed.push(address);
      mix = turn(mix, address, travel, [openDaw]);
    },
  };
  const deck = (deckId: "deck-a" | "deck-b") => ({
    change: (input: DjDeckChange) => {
      if (input.type === "effect" && input.change.type !== "set-dry-wet") {
        const { change } = input;
        mix = edit(mix, deckId, (channel) => ({
          effects: changeEffectTree(effectsOf(channel), change),
        }));
      }
    },
    load: () => Promise.resolve({ type: "loaded" as const }),
    transport: () => Promise.resolve(),
  });
  const actions = () => midiActionsOf(player, { deck });
  return {
    actions,
    get deckA() {
      return mix.channels["deck-a"] ?? {};
    },
    pressed,
    send: (targetId: string, value: number) =>
      actions()
        .find((action) => action.targetId === targetId)
        ?.dispatch(value),
  };
}

/** What DJ mode offers a controller on these effects, and what each move does. */
const todays = (tree: readonly EffectConfig[]) => {
  const changes: ChannelEffectsChange[] = [];
  const actions = createEffectMidiActions({
    change: (factory: EffectChangeFactory) => {
      const change = factory(tree);
      if (change) {
        changes.push(change);
      }
    },
    deckId: "deck-a",
    tree,
  });
  return {
    actions,
    /** The effects after a move. */
    after: (targetId: string, value: number): EffectConfig[] => {
      changes.length = 0;
      actions.find((action) => action.targetId === targetId)?.dispatch(value);
      let all = [...tree];
      for (const change of changes) {
        if (change.type !== "set-dry-wet") {
          all = changeEffectTree(all, change);
        }
      }
      return all;
    },
  };
};

describe("MIDI mappings", () => {
  test("a mapping saved while a knob had another name finds it on a deck, in a branch too", () => {
    const formerly = (actions: readonly MidiAction[]) =>
      actions.flatMap(({ formerly: old, targetId }) =>
        old === undefined ? [] : [`${targetId} was ${old}`]
      );
    const found = formerly(openDesk().actions());
    const chain = `deck-a:effect:split:chain:${split.chains[0]?.id}`;
    expect(found).toContain(
      `${chain}:effect:inner:midBell.gain was ${chain}:effect:inner:midBellGain`
    );
    expect(found.toSorted()).toEqual(formerly(todays(TREE).actions).toSorted());
  });

  test("every target of the presets is there, but the mixer's own", () => {
    const targets = new Set(
      openDesk()
        .actions()
        .map(({ targetId }) => targetId)
    );
    const wanted = MIDI_PRESETS.flatMap(({ mappings }) =>
      mappings.map(({ targetId }) => targetId)
    ).filter((targetId) => !targetId.startsWith("mixer:"));
    expect(wanted.filter((targetId) => !targets.has(targetId))).toEqual([]);
  });

  test("every mapping that could be saved on an effect moves it to the same value", () => {
    const now = todays(TREE);
    const offered = new Set(
      openDesk()
        .actions()
        .map(({ targetId }) => targetId)
    );
    const missing: string[] = [];
    const others: unknown[] = [];
    for (const { targetId } of now.actions) {
      if (!offered.has(targetId)) {
        missing.push(targetId);
        continue;
      }
      for (const value of [0, 0.25, 0.5, 1]) {
        const desk = openDesk();
        desk.send(targetId, value);
        const [one, other] = [
          effectsOf(desk.deckA),
          now.after(targetId, value),
        ].map((tree) => JSON.stringify(tree, roundNumbers));
        if (one !== other) {
          others.push({ one, other, targetId, value });
        }
      }
    }
    expect(missing).toEqual([]);
    expect(others).toEqual([]);
  });

  test("a mapping saved on a knob that is gone stays within what that knob did", () => {
    const now = todays(TREE);
    for (const value of [-0.5, 1.5]) {
      const desk = openDesk();
      desk.send("deck-a:effect:pitch:pitchFactor", value);
      expect(effectsOf(desk.deckA)).toEqual(
        now.after("deck-a:effect:pitch:pitchFactor", value)
      );
    }
  });

  test("the strip goes as far as it did", () => {
    const desk = openDesk();
    desk.send("deck-a:volume", 0.7);
    desk.send("deck-a:speed", 0.5);
    desk.send("deck-a:filter", 0.25);
    desk.send("deck-a:pan", 1);
    desk.send("deck-a:effects-drywet", 0.4);
    expect(desk.deckA).toMatchObject({
      filter: -0.5,
      pan: 1,
      speed: 1.25,
      volume: 0.7,
      wet: 0.4,
    });
    desk.send("deck-a:play-pause", 1);
    expect(desk.pressed.at(-1)).toBe("deck-a:play");
  });

  test("every knob knows where its value stands", () => {
    const now = todays(TREE);
    const desk = openDesk();
    desk.send("deck-a:volume", 0.7);
    desk.send("deck-a:speed", 0.5);
    const values = new Map(
      desk.actions().map(({ knob, targetId }) => [targetId, knob?.now()])
    );
    expect(values.get("deck-a:volume")).toBeCloseTo(0.7);
    expect(values.get("deck-a:speed")).toBeCloseTo(1.25);
    const known = now.actions.filter(({ knob }) => knob?.now() !== undefined);
    expect(known.length).toBeGreaterThan(20);
    for (const { knob, targetId } of known) {
      expect([targetId, values.get(targetId)?.toFixed(6)]).toEqual([
        targetId,
        knob?.now()?.toFixed(6),
      ]);
    }
  });

  test("the cue key does nothing without headphones", () => {
    const without = openDesk(null);
    without.send("deck-a:cue", 1);
    expect(without.deckA.cue).toBeUndefined();
    const desk = openDesk();
    desk.send("deck-a:cue", 1);
    expect(desk.deckA.cue).toBe(true);
  });
});

/** Both ways count in floating point, in another order. */
function roundNumbers(_key: string, value: unknown): unknown {
  return typeof value === "number" ? Number(value.toPrecision(10)) : value;
}
