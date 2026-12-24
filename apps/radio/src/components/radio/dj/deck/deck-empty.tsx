import { cn } from "@avoid.quest/ui";

import { EffectChain } from "@/components/audio/effect-chain";
import type { EffectConfig, EffectType, Radio } from "@/lib/audio";

import { DjRadioList } from "../dj-radio-list";
import { DeckNextLine } from "./deck-next-line";

type DeckEmptyProps = {
  deckId: "deck-a" | "deck-b";
  radios: Radio[];
  effects: EffectConfig[];
  addEffect: (type: EffectType) => void;
  updateEffect: (effectId: string, config: Partial<EffectConfig>) => void;
  removeEffect: (effectId: string) => void;
  reorderEffects: (effectIds: string[]) => void;
  resetEffect: (effectId: string, patch: Partial<EffectConfig>) => void;
  className?: string;
};

/** Empty deck: search and pick a source right here. Drops still work. */
export function DeckEmpty({
  deckId,
  radios,
  effects,
  addEffect,
  updateEffect,
  removeEffect,
  reorderEffects,
  resetEffect,
  className,
}: DeckEmptyProps) {
  return (
    <div className={cn("flex h-full min-h-0 flex-col", className)}>
      <DeckNextLine className="mt-0 mb-1.5" deckId={deckId} />
      <div className="flex min-h-0 flex-1 flex-col">
        <DjRadioList deckId={deckId} radios={radios} />
      </div>
      <p className="text-muted-foreground shrink-0 py-1.5 text-center text-xs [@media(pointer:coarse)]:hidden">
        or drop an audio file here
      </p>

      {effects.length > 0 && (
        <div className="border-border-subtle shrink-0 border-t px-2 py-2">
          <EffectChain
            deckId={deckId}
            effects={effects}
            onAddEffect={addEffect}
            onRemoveEffect={removeEffect}
            onReorderEffects={reorderEffects}
            onResetEffect={resetEffect}
            onUpdateEffect={updateEffect}
            showAddButton={false}
          />
        </div>
      )}
    </div>
  );
}
