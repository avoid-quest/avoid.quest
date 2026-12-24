// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import {
  Accordion,
  Badge,
  Button,
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useIsMobile,
} from "@avoid.quest/ui";
import { InfoIcon, MicIcon, MicOffIcon } from "lucide-react";
import { useMemo } from "react";

import { EffectChain } from "@/components/audio/effect-chain";
import type { ChannelSelection } from "@/lib/audio";

import { BrowserAudioHelp } from "../../browser-audio-form";
import { DeckChannelStrip } from "./deck-channel-strip";
import { useDeckContext } from "./deck-context";
import { DeckFooter } from "./deck-footer";
import { DeckMenu } from "./deck-header";
import { DeckNextLine } from "./deck-next-line";
import {
  AccordionSection,
  buildChannelOptions,
  deserializeSelection,
  serializeSelection,
} from "./deck-panel-sections";

type DeviceInputContentProps = {
  deviceLabel: string;
  channelSelection: ChannelSelection;
  channelCount: number;
  isPlaying: boolean;
  isLoading: boolean;
  deckId: "deck-a" | "deck-b";
  onToggleMute: () => void;
  onChannelSelectionChange: (selection: ChannelSelection) => void;
  onChangeDevice: () => void;
  onClear: () => void;
};

export function DeviceInputContent({
  deviceLabel,
  channelSelection,
  channelCount,
  isPlaying,
  isLoading,
  deckId,
  onToggleMute,
  onChannelSelectionChange,
  onChangeDevice,
  onClear,
}: DeviceInputContentProps) {
  const {
    effects,
    effectsTempo,
    addEffect,
    updateEffect,
    removeEffect,
    reorderEffects,
    resetEffect,
    setEffectsTempo,
    radio,
    reset,
  } = useDeckContext();
  const isMobile = useIsMobile(1024);

  const channelOptions = useMemo(
    () => buildChannelOptions(channelCount),
    [channelCount]
  );
  const selectedKey = serializeSelection(channelSelection);
  const selectedLabel =
    channelOptions.find((option) => option.key === selectedKey)?.label ??
    selectedKey;
  const handleChannelSelectionChange = (value: string | null) => {
    if (value !== null) {
      onChannelSelectionChange(deserializeSelection(value));
    }
  };

  const sharedControls = (
    <>
      <div>
        <div className="border-border-subtle bg-muted/30 flex items-center gap-2 rounded-md border p-2">
          <MicIcon className="text-muted-foreground size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">
            {deviceLabel}
          </span>
          <Badge
            className="shrink-0"
            variant={isPlaying ? "default" : "secondary"}
          >
            {isPlaying ? "Live" : "Muted"}
          </Badge>
          <DeckMenu
            className="lg:hidden"
            deckId={deckId}
            onReset={reset}
            radio={radio}
          />
        </div>
        <DeckNextLine deckId={deckId} />
      </div>
      {radio?.platformMetadata?.platform === "device-input" &&
      radio.platformMetadata.capture === "display" ? (
        <BrowserAudioHelp url={radio.platformMetadata.sourceUrl} />
      ) : null}
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground flex w-16 shrink-0 items-center gap-1 text-xs font-medium">
          Channel
          {channelCount <= 2 && (
            <Tooltip>
              <TooltipTrigger
                render={<span className="inline-flex cursor-help" />}
              >
                <InfoIcon className="size-3" />
              </TooltipTrigger>
              <TooltipContent className="max-w-56" side="top">
                Browsers limit audio input to 2 channels per device. To route
                other channels, create an Aggregate Device in macOS Audio MIDI
                Setup or use virtual audio routing software.
              </TooltipContent>
            </Tooltip>
          )}
        </span>
        <Select
          onValueChange={handleChannelSelectionChange}
          value={selectedKey}
        >
          <SelectTrigger
            aria-label="Input channels"
            className="flex-1"
            size="xs"
          >
            <SelectValue>{selectedLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {channelOptions.map((option) => (
              <SelectItem key={option.key} value={option.key}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button
        className="w-full"
        disabled={isLoading}
        onClick={onToggleMute}
        size="sm"
        variant={isPlaying ? "destructive" : "default"}
      >
        {isPlaying ? (
          <>
            <MicOffIcon />
            Mute
          </>
        ) : (
          <>
            <MicIcon />
            Go live
          </>
        )}
      </Button>
    </>
  );

  // Same effects section as a loaded deck.
  const effectsPanel = (
    <Accordion className="w-full min-w-0" defaultValue={["effects"]} multiple>
      <AccordionSection
        title={`Effects${effects.length > 0 ? ` (${effects.length})` : ""}`}
        value="effects"
      >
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
      </AccordionSection>
    </Accordion>
  );

  if (isMobile) {
    // With no mixer column, the tabbed deck carries its channel strip.
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          <div className="flex w-full max-w-full min-w-0 flex-col gap-1.5 sm:gap-2">
            {sharedControls}
            <div className="border-border-subtle bg-muted/30 rounded-md border px-2 py-2">
              <DeckChannelStrip />
            </div>
            {effectsPanel}
          </div>
        </div>
        <DeckFooter
          isDeviceInput
          onChangeDevice={onChangeDevice}
          onClear={onClear}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 pr-3">
          {sharedControls}
          {effectsPanel}
        </div>
      </ScrollArea>
      <DeckFooter
        isDeviceInput
        onChangeDevice={onChangeDevice}
        onClear={onClear}
      />
    </div>
  );
}
