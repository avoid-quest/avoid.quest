import { Accordion, ScrollArea, useIsMobile } from "@avoid.quest/ui";

import { EffectChain } from "@/components/audio/effect-chain";
import { useRadioMetadata } from "@/lib/hooks/use-radio-metadata";

import { DeckChannelStrip } from "./deck-channel-strip";
import { useDeckContext } from "./deck-context";
import { DeckFooter } from "./deck-footer";
import { AccordionSection } from "./deck-panel-sections";
import { DeckTracklist } from "./deck-tracklist";
import { DeckTransport } from "./deck-transport";

type LoadedDeckContentProps = {
  onChangeUrl?: () => void;
  onClear: () => void;
};

export function LoadedDeckContent({
  onChangeUrl,
  onClear,
}: LoadedDeckContentProps) {
  const {
    effects,
    deckId,
    radio,
    isPlaying,
    isLoading,
    isFileSource,
    hasTracklist,
    tracks,
    currentTrackIndex,
    addEffect,
    updateEffect,
    removeEffect,
    reorderEffects,
    resetEffect,
    effectsTempo,
    setEffectsTempo,
  } = useDeckContext();
  const isMobile = useIsMobile(1024);
  const { metadata } = useRadioMetadata({
    poll: isPlaying && !isLoading,
    radio,
  });

  const effectsPanel = (
    <EffectChain
      deckId={deckId}
      effects={effects}
      onAddEffect={addEffect}
      onRemoveEffect={removeEffect}
      onReorderEffects={reorderEffects}
      onResetEffect={resetEffect}
      onTempoChange={setEffectsTempo}
      onUpdateEffect={updateEffect}
      tempo={effectsTempo}
    />
  );

  if (isMobile) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          <div className="flex w-full max-w-full min-w-0 flex-col gap-1.5 pr-0 sm:gap-2 sm:pr-3">
            <DeckTransport nowPlaying={metadata} />
            <div className="border-border-subtle bg-muted/30 rounded-md border px-2 py-2">
              <DeckChannelStrip />
            </div>
            <Accordion
              className="space-y-1"
              defaultValue={effects.length > 0 ? ["effects"] : []}
              multiple
            >
              {hasTracklist && tracks ? (
                <AccordionSection
                  title={`Tracks (${currentTrackIndex + 1}/${tracks.length})`}
                  value="tracks"
                >
                  <DeckTracklist />
                </AccordionSection>
              ) : null}
              <AccordionSection
                title={`Effects${effects.length > 0 ? ` (${effects.length})` : ""}`}
                value="effects"
              >
                {effectsPanel}
              </AccordionSection>
            </Accordion>
          </div>
        </div>
        <DeckFooter
          isFileSource={isFileSource}
          onChangeUrl={onChangeUrl}
          onClear={onClear}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <DeckTransport nowPlaying={metadata} />
      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
        <Accordion
          className="w-full min-w-0 space-y-1"
          defaultValue={["effects"]}
          multiple
        >
          {hasTracklist && tracks ? (
            <AccordionSection
              title={`Tracks (${currentTrackIndex + 1}/${tracks.length})`}
              value="tracks"
            >
              <DeckTracklist />
            </AccordionSection>
          ) : null}
          <AccordionSection
            title={`Effects${effects.length > 0 ? ` (${effects.length})` : ""}`}
            value="effects"
          >
            {effectsPanel}
          </AccordionSection>
        </Accordion>
      </ScrollArea>
      <div className="mt-auto">
        <DeckFooter
          isFileSource={isFileSource}
          onChangeUrl={onChangeUrl}
          onClear={onClear}
        />
      </div>
    </div>
  );
}
