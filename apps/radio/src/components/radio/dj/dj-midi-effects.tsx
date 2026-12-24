import { useEffect, useRef } from "react";

import { djOnPlayer } from "@/lib/dj-on-player/current";
import { useDeckAState, useDeckBState } from "@/lib/hooks/use-deck-state";
import { useMidiEffectRegistration } from "@/lib/hooks/use-midi-effect-registration";
import { getMidiControl } from "@/lib/midi";

/** Both decks keep their MIDI actions across tab and layout changes. */
export function DjMidiEffects() {
  return djOnPlayer.midiActions ? <PlayerActions /> : <EffectActions />;
}

function EffectActions() {
  const deckA = useDeckAState();
  const deckB = useDeckBState();
  useMidiEffectRegistration("deck-a", deckA.effects);
  useMidiEffectRegistration("deck-b", deckB.effects);
  return null;
}

type Actions = ReturnType<ReturnType<typeof getMidiControl>["bindActions"]>;

/** On kit's player everything has an address, so what comes and goes with an effect is a new list. */
function PlayerActions() {
  const { effects: onA } = useDeckAState();
  const { effects: onB } = useDeckBState();
  const actions = useRef<Actions>(null);

  useEffect(() => {
    const bound = getMidiControl().bindActions();
    actions.current = bound;
    return () => {
      actions.current = null;
      bound.dispose();
    };
  }, []);
  useEffect(() => {
    actions.current?.update(djOnPlayer.midiActions?.() ?? []);
  }, [onA, onB]);
  return null;
}
