import { scaleMapping } from "@avoid.quest/media/opendaw";

import type { DjDeckModule } from "@/lib/dj-deck";
import type { DeckRecord, MixerRecord } from "@/lib/hooks/use-dj-state";

import type { MidiAction } from "./types";

type StaticMidiActionDependencies = {
  decks: Pick<DjDeckModule, "deck">;
  /** What the decks and the mixer are set to, so that a knob waits for it. */
  getDeck?: (deckId: "deck-a" | "deck-b") => DeckRecord | undefined;
  getMixer?: () => MixerRecord | undefined;
  setCrossfadePosition: (position: number) => void;
  setHeadphoneVolume: (volume: number) => void;
  setMasterVolume: (volume: number) => void;
};

/** A knob from `min` to `max`. */
const knobOf = (
  min: number,
  max: number,
  now: () => number | undefined,
  set: (value: number) => void
): Pick<MidiAction, "dispatch" | "knob" | "type"> => {
  const mapping = scaleMapping(min, max);
  return {
    dispatch: (travel) => set(mapping.y(travel)),
    knob: { mapping, now },
    type: "continuous",
  };
};

function createDeckActions(
  deckId: "deck-a" | "deck-b",
  decks: StaticMidiActionDependencies["decks"],
  getDeck: StaticMidiActionDependencies["getDeck"]
): MidiAction[] {
  const deck = () => getDeck?.(deckId);
  const change = (
    next: Parameters<ReturnType<typeof decks.deck>["change"]>[0]
  ) => decks.deck(deckId).change(next);
  return [
    {
      dispatch: () => {
        decks
          .deck(deckId)
          .transport({ type: "toggle" })
          .catch(() => undefined);
      },
      group: deckId,
      label: "Play/Pause",
      targetId: `${deckId}:play-pause`,
      type: "button",
    },
    {
      dispatch: () => decks.deck(deckId).change({ type: "cue" }),
      group: deckId,
      label: "CUE",
      targetId: `${deckId}:cue`,
      type: "button",
    },
    {
      ...knobOf(
        0,
        1,
        () => deck()?.volume,
        (volume) => change({ type: "volume", volume })
      ),
      group: deckId,
      label: "Volume",
      range: { max: 1.585, min: 0, step: 0.01 },
      targetId: `${deckId}:volume`,
    },
    {
      ...knobOf(
        0.5,
        2,
        () => deck()?.speed,
        (speed) => change({ speed, type: "speed" })
      ),
      group: deckId,
      label: "Speed",
      range: { max: 2, min: 0.5, step: 0.01 },
      targetId: `${deckId}:speed`,
    },
    {
      ...knobOf(
        -1,
        1,
        () => deck()?.channelFilter,
        (value) => change({ type: "channel-filter", value })
      ),
      group: deckId,
      label: "Filter",
      range: { max: 1, min: -1, step: 0.01 },
      targetId: `${deckId}:filter`,
    },
    {
      ...knobOf(
        0,
        1,
        () => deck()?.effectsDryWet,
        (value) => change({ type: "effects-dry-wet", value })
      ),
      group: deckId,
      label: "FX Dry/Wet",
      range: { max: 1, min: 0, step: 0.01 },
      targetId: `${deckId}:effects-drywet`,
    },
    {
      ...knobOf(
        -1,
        1,
        () => deck()?.pan,
        (pan) => change({ pan, type: "pan" })
      ),
      group: deckId,
      label: "Pan",
      range: { max: 1, min: -1, step: 0.01 },
      targetId: `${deckId}:pan`,
    },
  ];
}

export function createStaticMidiActions({
  decks,
  getDeck,
  getMixer,
  setCrossfadePosition,
  setHeadphoneVolume,
  setMasterVolume,
}: StaticMidiActionDependencies): MidiAction[] {
  return [
    ...createDeckActions("deck-a", decks, getDeck),
    ...createDeckActions("deck-b", decks, getDeck),
    {
      ...knobOf(
        0,
        1,
        () => getMixer?.()?.crossfadePosition,
        setCrossfadePosition
      ),
      group: "mixer",
      label: "Crossfader",
      range: { max: 1, min: 0, step: 0.01 },
      targetId: "mixer:crossfader",
    },
    {
      ...knobOf(0, 1, () => getMixer?.()?.masterVolume, setMasterVolume),
      group: "mixer",
      label: "Master Volume",
      range: { max: 1, min: 0, step: 0.01 },
      targetId: "mixer:master-volume",
    },
    {
      ...knobOf(0, 1, () => getMixer?.()?.headphoneVolume, setHeadphoneVolume),
      group: "mixer",
      label: "Headphone Volume",
      range: { max: 1, min: 0, step: 0.01 },
      targetId: "mixer:headphone-volume",
    },
  ];
}
