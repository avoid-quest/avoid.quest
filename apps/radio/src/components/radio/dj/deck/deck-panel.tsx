// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { cn } from "@avoid.quest/ui";
import { useLayoutEffect, useRef, useState } from "react";

import type { EffectConfig, EffectType, Radio } from "@/lib/audio";
import { setDjTempo } from "@/lib/dj-actions";
import { createDjDeckEffectChange, getDjDeckModule } from "@/lib/dj-deck";
import type { DeckId } from "@/lib/dj-deck";
import {
  atTrack,
  getCurrentTrackIndex,
} from "@/lib/external-url/metadata-helpers";
import { useDeckAState, useDeckBState } from "@/lib/hooks/use-deck-state";
import { useDjTempo } from "@/lib/hooks/use-dj-session";
import { useSessionRadios } from "@/lib/hooks/use-session-radios";
import { useThrottledParam } from "@/lib/hooks/use-throttled-param";
import {
  isDeviceInputMetadata,
  isFileMetadata,
  isStaticAudioMetadata,
} from "@/lib/platform-types";
import type { DeviceInputMetadata } from "@/lib/platform-types";
import { reportFailureOf } from "@/lib/report-failure";
import { useArrival } from "@/lib/stores/deck-arrival-store";
import { setDjError, useDjError } from "@/lib/stores/dj-runtime-store";
import { usePlaybackChannelRuntimeView } from "@/lib/stores/playback-runtime-store";

import { InlineError } from "../../inline-error";
import { describeFileLoadFailure } from "../file-load-failure";
import { DeckProvider } from "./deck-context";
import type { DeckContextValue } from "./deck-context";
import { DeviceInputContent } from "./deck-device-input-content";
import { changeDjEffectWithUndo } from "./deck-effect-undo";
import { DeckEmpty } from "./deck-empty";
import { DeckHeader } from "./deck-header";
import { LoadedDeckContent } from "./deck-loaded-content";
import {
  calculateHasTracklist,
  getChangeSourceSearchPlatform,
  isStreamingMetadata,
  resolveDeckPanelContentKind,
} from "./deck-panel-helpers";
import {
  deckLoads,
  fittingForm,
  PendingSourceForm,
  SourceChangeForm,
} from "./deck-source-forms";
import type { SourceForm } from "./deck-source-forms";
import { useFileDrop } from "./use-file-drop";

// ============================================================================
// Entry point: DeckPanel renders A or B
// ============================================================================

type DeckPanelProps = {
  className?: string;
  deckId: "deck-a" | "deck-b";
  radios?: Radio[];
  visible?: boolean;
};

export function DeckPanel({
  className,
  deckId,
  radios = [],
  visible = true,
}: DeckPanelProps) {
  if (deckId === "deck-a") {
    return (
      <DeckPanelA className={className} radios={radios} visible={visible} />
    );
  }
  return <DeckPanelB className={className} radios={radios} visible={visible} />;
}

function DeckPanelA({
  className,
  radios,
  visible,
}: {
  className?: string;
  radios: Radio[];
  visible: boolean;
}) {
  const deckState = useDeckAState();
  return (
    <DeckPanelInner
      className={className}
      deckId="deck-a"
      deckState={deckState}
      radios={radios}
      visible={visible}
    />
  );
}

function DeckPanelB({
  className,
  radios,
  visible,
}: {
  className?: string;
  radios: Radio[];
  visible: boolean;
}) {
  const deckState = useDeckBState();
  return (
    <DeckPanelInner
      className={className}
      deckId="deck-b"
      deckState={deckState}
      radios={radios}
      visible={visible}
    />
  );
}

// ============================================================================
// DeckPanelInner — the main deck logic container
// ============================================================================

type DeckPanelInnerProps = {
  className?: string;
  deckId: "deck-a" | "deck-b";
  deckState: ReturnType<typeof useDeckAState>;
  radios: Radio[];
  visible: boolean;
};

function effectActionsOf(deckId: DeckId) {
  const deck = getDjDeckModule().deck(deckId);
  return {
    addEffect: (type: EffectType) =>
      deck.change(createDjDeckEffectChange(type)),
    removeEffect: (effectId: string) =>
      changeDjEffectWithUndo(deckId, { effectId, type: "remove" }),
    reorderEffects: (effectIds: string[]) =>
      deck.change({
        change: { effectIds, type: "reorder" },
        type: "effect",
      }),
    resetEffect: (effectId: string, patch: Partial<EffectConfig>) =>
      changeDjEffectWithUndo(deckId, { effectId, patch, type: "update" }, true),
    updateEffect: (effectId: string, patch: Partial<EffectConfig>) => {
      const change = { effectId, patch, type: "update" } as const;
      if ("chains" in patch) {
        changeDjEffectWithUndo(deckId, change);
      } else {
        deck.change({ change, type: "effect" });
      }
    },
  };
}

/** What kind of source is on the deck, and where it is in its tracks. */
function sourceOf(radio: Radio | null, isStation: boolean | undefined) {
  const metadata = radio?.platformMetadata;
  return {
    currentTrackIndex: radio?.streamUrl
      ? getCurrentTrackIndex(metadata, radio.streamUrl)
      : 0,
    hasTracklist: calculateHasTracklist(metadata),
    isFileSource:
      isFileMetadata(metadata) ||
      (isStaticAudioMetadata(metadata) && !isStation),
    metadata,
    tracks: isStreamingMetadata(metadata) ? metadata.tracks : undefined,
  };
}

/** The form that changes the source, which closes when another one arrives. */
function useSourceForm(source: {
  id: Radio["id"];
  soundId: string | null;
  streamUrl: string | undefined;
}) {
  const [openForm, setOpenForm] = useState<SourceForm | null>(null);
  // Every fader hands the deck a new `radio` object, so that isn't it. A device or shared tab
  // keeps the deck's id and has no stream URL, but every load that commits plays on a new sound.
  const [lastSource, setLastSource] = useState(source);
  if (
    source.id !== lastSource.id ||
    source.streamUrl !== lastSource.streamUrl ||
    source.soundId !== lastSource.soundId
  ) {
    setLastSource(source);
    // The picker is done with any of them. The other forms stay while the
    // deck moves to the next track of the same item.
    if (source.id !== lastSource.id || openForm === "picker") {
      setOpenForm(null);
    }
  }
  return { openForm, setOpenForm };
}

function InputDeck({
  deckId,
  deckState: { isLoading, isPlaying, pause, play, radio },
  metadata,
  onChangeSource,
  onClear,
}: Pick<DeckPanelInnerProps, "deckId" | "deckState"> & {
  metadata: DeviceInputMetadata;
  onChangeSource: (form: SourceForm) => void;
  onClear: () => void;
}) {
  const handleToggleMute = () => {
    if (isPlaying) {
      pause();
    } else {
      void play();
    }
  };
  return (
    <DeviceInputContent
      channelCount={metadata.channelCount ?? 2}
      channelSelection={metadata.channelSelection ?? { left: 0, right: 1 }}
      deckId={deckId}
      deviceLabel={metadata.deviceLabel ?? radio?.name}
      isLoading={isLoading}
      isPlaying={isPlaying}
      onChangeDevice={() =>
        onChangeSource(metadata.capture === "display" ? "picker" : "device")
      }
      onChannelSelectionChange={(selection) =>
        getDjDeckModule()
          .deck(deckId)
          .change({ selection, type: "device-channel-selection" })
      }
      onClear={onClear}
      onToggleMute={handleToggleMute}
    />
  );
}

function DeckPanelInner({
  className,
  deckId,
  deckState,
  radios,
  visible,
}: DeckPanelInnerProps) {
  const {
    radio,
    isPlaying,
    isLoading,
    isBuffering,
    volume,
    play,
    pause,
    setVolume,
    soundId,
    reset,
    pan,
    speed,
    channelFilter,
    effectsDryWet,
    effects,
    repeat,
    autoplay,
    setPan,
    setSpeed,
    setChannelFilter,
    setEffectsDryWet,
    setRepeat,
    setAutoplay,
    seek,
    loadSource,
    pendingPlatform,
    cancelPendingSource,
  } = deckState;
  const sessionRadios = useSessionRadios();
  const searchRadios = [...radios, ...sessionRadios];
  const deckError = useDjError(deckId);
  const arrival = useArrival(deckId);
  const effectsTempo = useDjTempo();

  // Throttle channel strip setters
  const throttledSetPan = useThrottledParam(setPan);
  const throttledSetSpeed = useThrottledParam(setSpeed);
  const throttledSetChannelFilter = useThrottledParam(setChannelFilter);
  const throttledSetEffectsDryWet = useThrottledParam(setEffectsDryWet);
  const throttledSetVolume = useThrottledParam(setVolume);

  const effectActions = effectActionsOf(deckId);
  const deckSide = deckId === "deck-a" ? "left" : "right";
  const { isStation } = usePlaybackChannelRuntimeView(deckId);
  const { currentTrackIndex, hasTracklist, isFileSource, metadata, tracks } =
    sourceOf(radio, isStation);
  const { openForm, setOpenForm } = useSourceForm({
    id: radio?.id,
    soundId,
    streamUrl: radio?.streamUrl,
  });

  const loads = deckLoads(loadSource);
  const drop = useFileDrop((file) => {
    loads
      .file(file)
      .then((failure) => {
        // A dropped file has no form to report to, so the mixer does.
        if (failure !== null) {
          setDjError(describeFileLoadFailure(failure), deckId);
        }
      })
      .catch(reportFailureOf("loadDeckSource"));
  });

  const handleClear = () => {
    loadSource({ autoPlay: false, radio: null, type: "track" }).catch(
      reportFailureOf("clearDeckSource")
    );
  };

  const handleLoadTrack = async (streamUrl: string, trackIndex: number) => {
    if (!radio) {
      return;
    }
    await loadSource({
      autoPlay: true,
      radio: atTrack(radio, trackIndex),
      streamUrl,
      type: "track-url",
    });
  };

  const handleChangeSource = () => {
    if (isFileSource) {
      setOpenForm("file");
    } else {
      setOpenForm(getChangeSourceSearchPlatform(metadata) ? "url" : "picker");
    }
  };

  // Beside Play it says why the deck doesn't play. While it does, it is about something else, like
  // the next track, and the seek bar stays.
  const isLive = isPlaying && !isLoading;

  const area = useRef<HTMLDivElement>(null);
  const hasFocus = useRef(false);
  const isArriving = arrival !== null;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the keyboard: what has the focus goes away with an arrival, and Tab goes on from the deck
  useLayoutEffect(() => {
    if (hasFocus.current) {
      area.current?.focus();
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- an arrival that starts or ends takes away what has the focus
  }, [isArriving]);

  // Build the DeckContext value for child components
  const contextValue: DeckContextValue = {
    ...effectActions,
    autoplay,
    channelFilter,
    currentTrackIndex,
    deckId,
    deckSide,
    effects,
    effectsDryWet,
    effectsTempo,
    error: isLive ? null : deckError,
    hasTracklist,
    isBuffering,
    isFileSource,
    isLoading,
    isPlaying,
    loadTrack: handleLoadTrack,
    metadata,
    pan,
    pause,
    play,
    radio,
    repeat,
    reset,
    seek,
    setAutoplay,
    setChannelFilter: throttledSetChannelFilter,
    setEffectsDryWet: throttledSetEffectsDryWet,
    setEffectsTempo: setDjTempo,
    setPan: throttledSetPan,
    setRepeat,
    setSpeed: throttledSetSpeed,
    setVolume: throttledSetVolume,
    soundId,
    speed,
    tracks,
    visible,
    volume,
  };

  const kind = resolveDeckPanelContentKind(!!radio, pendingPlatform);
  const form = fittingForm(openForm, metadata, isFileSource);
  let content: React.ReactNode;
  // A loaded track or station says it beside its own Play.
  let isErrorInside = false;
  if (kind === "empty") {
    content = (
      <DeckEmpty
        {...effectActions}
        deckId={deckId}
        effects={effects}
        radios={radios}
      />
    );
  } else if (kind !== "loaded") {
    content = (
      <PendingSourceForm
        deckId={deckId}
        kind={kind}
        loads={loads}
        onCancel={cancelPendingSource}
        platform={pendingPlatform}
        searchRadios={searchRadios}
      />
    );
  } else if (form) {
    content = (
      <SourceChangeForm
        deckId={deckId}
        form={form}
        loads={loads}
        metadata={metadata}
        onClose={() => setOpenForm(null)}
        radios={radios}
        searchRadios={searchRadios}
      />
    );
  } else if (isDeviceInputMetadata(metadata)) {
    content = (
      <DeckProvider value={contextValue}>
        <InputDeck
          deckState={deckState}
          deckId={deckId}
          metadata={metadata}
          onChangeSource={setOpenForm}
          onClear={handleClear}
        />
      </DeckProvider>
    );
  } else {
    // Normal deck (streaming/file)
    isErrorInside = true;
    content = (
      <DeckProvider value={contextValue}>
        <LoadedDeckContent
          onChangeUrl={handleChangeSource}
          onClear={handleClear}
        />
      </DeckProvider>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: DnD drop zone for native file drag
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: DnD drop zone for native file drag
    <div
      className={cn(
        "border-border-subtle relative flex h-full min-h-0 w-full flex-col transition-colors",
        drop.isOver ? "bg-primary/5 ring-primary/50 ring-2" : "",
        className
      )}
      {...drop.zone}
    >
      <DeckHeader deckId={deckId} onReset={reset} radio={radio} />
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- only follows the focus of what is in it */}
      <div
        aria-label={deckId === "deck-a" ? "Deck A" : "Deck B"}
        className="flex h-full min-h-0 min-w-0 flex-col overflow-x-hidden px-1.5 pb-1.5 outline-none sm:px-2 sm:pb-2"
        onBlur={({ currentTarget, relatedTarget }) => {
          hasFocus.current = currentTarget.contains(relatedTarget);
        }}
        onFocus={() => {
          hasFocus.current = true;
        }}
        ref={area}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- deck-next-line.tsx finds it by this role, to give the focus back.
        role="group"
        tabIndex={-1}
      >
        {arrival ? (
          <DeckProvider
            value={{
              ...contextValue,
              currentTrackIndex: 0,
              error: null,
              hasTracklist: false,
              isArriving: true,
              isBuffering: false,
              isFileSource: false,
              isLoading: false,
              isPlaying: false,
              metadata: arrival.radio.platformMetadata,
              pause: arrival.stop,
              radio: arrival.radio,
              soundId: null,
              tracks: undefined,
            }}
          >
            <LoadedDeckContent
              onChangeUrl={arrival.stop}
              onClear={arrival.stop}
            />
          </DeckProvider>
        ) : null}
        {/* What it came from stays as it was, for when it doesn't get here. */}
        <div className={arrival ? "hidden" : "contents"}>
          {deckError && (isLive || !isErrorInside) ? (
            <InlineError className="mb-1.5 shrink-0">{deckError}</InlineError>
          ) : null}
          {content}
        </div>
      </div>
    </div>
  );
}
