// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import {
  Button,
  cn,
  AudioSlider as Slider,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@avoid.quest/ui";
import {
  AudioLinesIcon,
  HeadphonesIcon,
  SkipForwardIcon,
  TriangleAlertIcon,
  Volume2Icon,
} from "lucide-react";
import { useState } from "react";

import type { Radio } from "@/lib/audio";
import { useDeckA, useDeckB, useDjError } from "@/lib/hooks/use-dj-state";
import { useArrival } from "@/lib/stores/deck-arrival-store";
import { usePlaybackChannelRuntimeView } from "@/lib/stores/playback-runtime-store";
import { deckName, useDeckSong } from "@/lib/stores/song-deck-store";

import { InlineError } from "../inline-error";
import { DeckPanel } from "./deck/deck-panel";
import { DeckMeter } from "./shared/deck-meter";

type DjConsoleMobileProps = {
  radios: Radio[];
  crossfadePosition: number;
  masterVolume: number;
  deckACueEnabled: boolean;
  deckBCueEnabled: boolean;
  isCueActive: boolean;
  onCrossfadeChange: (position: number) => void;
  onMasterVolumeChange: (volume: number) => void;
  onDeckACueChange: (enabled: boolean) => void;
  onDeckBCueChange: (enabled: boolean) => void;
};

/** That a song is next on a deck, while the deck itself is out of sight. */
function DeckTabNext({ deckId }: { deckId: "deck-a" | "deck-b" }) {
  const { next } = useDeckSong(deckId);
  return next ? (
    <SkipForwardIcon
      aria-label={`Next: ${next.name}`}
      className="size-3"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An inline drawing, in the colour of the text.
      role="img"
    />
  ) : null;
}

/** Whether a deck plays, or why it doesn't while its own words are out of sight. */
function DeckTabState({
  deckId,
  isOpen,
}: {
  deckId: "deck-a" | "deck-b";
  isOpen: boolean;
}) {
  const { isLoading, isPlaying } = usePlaybackChannelRuntimeView(deckId);
  const error = useDjError(deckId);
  if (isLoading) {
    return null;
  }
  // The deck may still play the track before the one that failed.
  if (error && !isOpen) {
    return (
      <TriangleAlertIcon
        aria-label={error}
        className="text-destructive ml-auto size-3 shrink-0"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An inline drawing, in the colour of the text.
        role="img"
      />
    );
  }
  return isPlaying ? (
    <AudioLinesIcon aria-label="Playing" className="ml-auto size-3 shrink-0" />
  ) : null;
}

export function DjConsoleMobile({
  radios,
  crossfadePosition,
  masterVolume,
  deckACueEnabled,
  deckBCueEnabled,
  isCueActive,
  onCrossfadeChange,
  onMasterVolumeChange,
  onDeckACueChange,
  onDeckBCueChange,
}: DjConsoleMobileProps) {
  const [mobileTab, setMobileTab] = useState<"left" | "right">("left");
  const deckA = useDeckA();
  const deckB = useDeckB();
  const arrivingOnA = useArrival("deck-a");
  const arrivingOnB = useArrival("deck-b");
  const djError = useDjError();
  const hiddenDeck = mobileTab === "left" ? "deck-b" : "deck-a";
  const hiddenError = useDjError(hiddenDeck);
  const handleDeckACueChange = () => onDeckACueChange(!deckACueEnabled);
  const handleDeckBCueChange = () => onDeckBCueChange(!deckBCueEnabled);
  const handleCrossfadeChange = ([value]: number[]) =>
    onCrossfadeChange((value ?? 50) / 100);
  const handleMasterVolumeChange = ([value]: number[]) =>
    onMasterVolumeChange((value ?? 0) / 100);
  const handleDeckTabChange = (value: string) =>
    setMobileTab(value === "right" ? "right" : "left");

  return (
    // A phone on its side has no room for a deck under the mixer, so it stands beside it.
    <div className="sideways:grid sideways:grid-cols-2 sideways:grid-rows-[auto_auto_auto_1fr] flex h-full min-h-0 flex-col gap-1.5 sm:gap-2">
      {/* Mini Mixer Bar */}
      <div className="border-border-subtle bg-card/50 flex shrink-0 flex-col gap-2 rounded-lg border p-2">
        {/* Meters line up over the crossfader track, A left, B right */}
        <div className="flex items-center gap-2 px-7">
          <DeckMeter deckId="deck-a" orientation="horizontal" />
          <DeckMeter deckId="deck-b" orientation="horizontal" />
        </div>

        {/* Crossfader: the big cap, full width */}
        <div
          className="flex items-center gap-2 px-1"
          style={{ touchAction: "none" }}
        >
          <span className="w-4 shrink-0 font-mono text-xs font-bold">A</span>
          <Slider
            aria-label="Crossfader"
            className="py-4"
            defaultMarkerValue={50}
            defaultValue={[50]}
            max={100}
            min={0}
            onValueChange={handleCrossfadeChange}
            size="lg"
            snapToDefault
            step={1}
            value={[crossfadePosition * 100]}
            variant="fader"
          />
          <span className="w-4 shrink-0 text-right font-mono text-xs font-bold">
            B
          </span>
        </div>

        {/* Cue A | master | cue B, like the desktop mixer */}
        <div className="flex items-center gap-2 px-1">
          {isCueActive ? (
            <Button
              aria-label="Cue deck A"
              aria-pressed={deckACueEnabled}
              className={cn(
                "text-2xs shrink-0 gap-1 font-mono tracking-wider uppercase",
                deckACueEnabled &&
                  "ring-foreground/30 ring-offset-background ring-2 ring-offset-1"
              )}
              onClick={handleDeckACueChange}
              size="sm"
              variant={deckACueEnabled ? "default" : "outline"}
            >
              <HeadphonesIcon className="size-3.5" />A
            </Button>
          ) : null}
          <div
            className="flex min-w-0 flex-1 items-center gap-2"
            style={{ touchAction: "none" }}
          >
            <Volume2Icon className="text-muted-foreground size-3.5 shrink-0" />
            <Slider
              aria-label="Master volume"
              className="py-2.5"
              defaultMarkerValue={100}
              defaultValue={[100]}
              max={100}
              min={0}
              onValueChange={handleMasterVolumeChange}
              step={1}
              value={[masterVolume * 100]}
              variant="fader"
            />
            <span className="text-2xs w-9 shrink-0 text-right font-mono tabular-nums">
              {Math.round(masterVolume * 100)}%
            </span>
          </div>
          {isCueActive ? (
            <Button
              aria-label="Cue deck B"
              aria-pressed={deckBCueEnabled}
              className={cn(
                "text-2xs shrink-0 gap-1 font-mono tracking-wider uppercase",
                deckBCueEnabled &&
                  "ring-foreground/30 ring-offset-background ring-2 ring-offset-1"
              )}
              onClick={handleDeckBCueChange}
              size="sm"
              variant={deckBCueEnabled ? "default" : "outline"}
            >
              <HeadphonesIcon className="size-3.5" />B
            </Button>
          ) : null}
        </div>
      </div>

      {djError?.trim() ? (
        <InlineError className="shrink-0">{djError}</InlineError>
      ) : null}

      {/* Beside the tabs: a screen reader doesn't say what changes inside one */}
      <output className="sr-only">
        {hiddenError ? `${deckName(hiddenDeck)}: ${hiddenError}` : null}
      </output>

      {/* Deck tabs */}
      <Tabs onValueChange={handleDeckTabChange} value={mobileTab}>
        <TabsList className="grid w-full shrink-0 grid-cols-2">
          <TabsTrigger
            className="min-w-0 justify-start gap-1.5 text-xs"
            value="left"
          >
            <span className="font-mono font-bold">A</span>
            <span className="truncate">
              {(arrivingOnA ?? deckA)?.radio?.name ?? "Empty"}
            </span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {mobileTab === "left" ? null : <DeckTabNext deckId="deck-a" />}
              <DeckTabState deckId="deck-a" isOpen={mobileTab === "left"} />
            </span>
          </TabsTrigger>
          <TabsTrigger
            className="min-w-0 justify-start gap-1.5 text-xs"
            value="right"
          >
            <span className="font-mono font-bold">B</span>
            <span className="truncate">
              {(arrivingOnB ?? deckB)?.radio?.name ?? "Empty"}
            </span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {mobileTab === "right" ? null : <DeckTabNext deckId="deck-b" />}
              <DeckTabState deckId="deck-b" isOpen={mobileTab === "right"} />
            </span>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {/* Deck content */}
      <div className="sideways:col-start-2 sideways:row-span-4 sideways:row-start-1 min-h-0 min-w-0 flex-1 overflow-hidden">
        <div
          className="h-full min-w-0"
          hidden={mobileTab !== "left"}
          inert={mobileTab !== "left"}
        >
          <DeckPanel
            deckId="deck-a"
            radios={radios}
            visible={mobileTab === "left"}
          />
        </div>
        <div
          className="h-full min-w-0"
          hidden={mobileTab !== "right"}
          inert={mobileTab !== "right"}
        >
          <DeckPanel
            deckId="deck-b"
            radios={radios}
            visible={mobileTab === "right"}
          />
        </div>
      </div>
    </div>
  );
}
