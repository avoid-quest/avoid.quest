import {
  describeEffect,
  isEffectContainer,
  knobsOf,
  scaleMapping,
  visitEffectTree,
} from "@avoid.quest/media/opendaw";
import type { NumberParameter } from "@avoid.quest/media/opendaw";
import type { Act, Address, Control, Player } from "@avoid.quest/media/player";

import { RETIRED_PARAMS } from "@/lib/audio/dsp/effects/retired-effects";
import type { EffectType } from "@/lib/audio/dsp/effects/types";
import type { DeckId, DjDeckHandle, DjDeckModule } from "@/lib/dj-deck";
import { formerTarget } from "@/lib/midi/effect-params";
import type { MidiAction } from "@/lib/midi/types";

import { DECKS, effectsOf } from "./mix";
import type { DeckTrack } from "./track";

/** What a deck lets a controller move, and the names that saved mappings know it by. */
const DECK_TARGETS: Readonly<Record<string, readonly [string, string]>> = {
  cue: ["cue", "CUE"],
  filter: ["filter", "Filter"],
  pan: ["pan", "Pan"],
  play: ["play-pause", "Play/Pause"],
  speed: ["speed", "Speed"],
  volume: ["volume", "Volume"],
  wet: ["effects-drywet", "FX Dry/Wet"],
};
const STEP = 0.01;
/** Where the travel of a knob ends, when the value can go further. */
const KNOBS: Readonly<Record<string, readonly [number, number]>> = {
  speed: [0.5, 2],
  volume: [0, 1],
};

type DjPlayer = Pick<
  Player<DeckTrack>,
  "controls" | "mix" | "set" | "travel" | "turn"
>;

const targetOf = (
  deckId: string,
  control: Control
): Pick<MidiAction, "group" | "label" | "targetId"> | undefined => {
  const path = control.address.slice(deckId.length + 1);
  if (path.startsWith("effect:")) {
    return {
      group: `${deckId}-effects`,
      label: control.label,
      targetId: control.address,
    };
  }
  const known = Object.hasOwn(DECK_TARGETS, path)
    ? DECK_TARGETS[path]
    : undefined;
  return (
    known && {
      group: deckId,
      label: known[1],
      targetId: `${deckId}:${known[0]}`,
    }
  );
};

const isInEffect = (
  address: Act | Address
): address is `${string}:effect:${string}` => address.includes(":effect:");

const actionOf = (
  player: DjPlayer,
  control: Control,
  target: Pick<MidiAction, "group" | "label" | "targetId">,
  /** An effect's knob, which turns along openDAW's own curve. */
  own?: NumberParameter
): MidiAction => {
  const { address } = control;
  if (control.kind === "value") {
    const { log, max, min } = control;
    const [, name = "", ...inEffect] = address.split(":");
    const strip = inEffect.length === 0 ? KNOBS[name] : undefined;
    const [from, to] = strip ?? [min, max];
    const scale = scaleMapping(from, to, log ? "log" : "linear");
    const mapping = own?.mapping ?? scale;
    return {
      ...target,
      dispatch: (travel) =>
        own && isInEffect(address)
          ? player.set(address, mapping.y(travel))
          : player.turn(address, travel),
      // A controller's knob waits until it meets the value.
      knob: {
        mapping,
        now: () => {
          const travel = player.travel(address);
          return travel === undefined ? undefined : scale.y(travel);
        },
      },
      range: { max, min, step: STEP },
      type: "continuous",
    };
  }
  return { ...target, dispatch: () => press(player, address), type: "button" };
};

const press = (player: DjPlayer, address: Act | Address): void => {
  // A key for the cue does nothing while there are no headphones.
  if (!address.endsWith(":cue") || player.mix.outputs?.cue?.deviceId) {
    player.turn(address);
  }
};

/** Knobs that are gone move what took their place, for the mappings saved on them. */
const retiredOf = (
  player: DjPlayer,
  deckId: DeckId,
  { change }: DjDeckHandle
): MidiAction[] => {
  const tree = effectsOf(player.mix.channels[deckId] ?? {});
  const actions: MidiAction[] = [];
  visitEffectTree(tree, ({ id, type }) => {
    const retired = RETIRED_PARAMS[type];
    if (!retired) {
      return;
    }
    const { key, label, max, min, patch } = retired;
    const own = player
      .controls(deckId)
      .find(({ address }) => address.endsWith(`:effect:${id}:enabled`));
    const prefix = own?.address.slice(0, -"enabled".length);
    if (prefix === undefined) {
      return;
    }
    actions.push({
      dispatch: (travel) =>
        change({
          change: {
            effectId: id,
            patch: patch(min + (max - min) * Math.min(1, Math.max(0, travel))),
            type: "update",
          },
          type: "effect",
        }),
      group: `${deckId}-effects`,
      label: `${describeEffect(type).name} - ${label}`,
      retired: true,
      targetId: `${prefix}${key}`,
      type: "continuous",
    });
  });
  return actions;
};

/** `deck-a:effect:echo:` and so on, by the type of the effect that is there. */
const effectPlaces = (
  player: DjPlayer,
  deckId: DeckId
): ReadonlyMap<string, EffectType> => {
  const places = new Map<string, EffectType>();
  const collect = (
    effects: ReturnType<typeof effectsOf>,
    prefix: string
  ): void => {
    for (const effect of effects) {
      const place = `${prefix}:effect:${effect.id}`;
      places.set(place, effect.type);
      for (const chain of isEffectContainer(effect) ? effect.chains : []) {
        collect(chain.effects, `${place}:chain:${chain.id}`);
      }
    }
  };
  collect(effectsOf(player.mix.channels[deckId] ?? {}), deckId);
  return places;
};

/** All that a controller can move on both decks, by its address. */
export function midiActionsOf(
  player: DjPlayer,
  decks: Pick<DjDeckModule, "deck">
): MidiAction[] {
  return DECKS.flatMap((deckId) => {
    const places = effectPlaces(player, deckId);
    return [
      ...player.controls(deckId).flatMap((control) => {
        const target = targetOf(deckId, control);
        if (!target) {
          return [];
        }
        const colon = control.address.lastIndexOf(":");
        const place = control.address.slice(0, colon);
        const name = control.address.slice(colon + 1);
        const type = places.get(place);
        const own = type && knobsOf(type).find(({ key }) => key === name);
        return [
          {
            ...actionOf(player, control, target, own || undefined),
            ...(type && formerTarget(place, type, name)),
          },
        ];
      }),
      ...retiredOf(player, deckId, decks.deck(deckId)),
    ];
  });
}
