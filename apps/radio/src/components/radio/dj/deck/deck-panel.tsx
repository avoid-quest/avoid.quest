// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { Button, cn } from "@avoid.quest/ui";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type {
  ChannelSelection,
  EffectConfig,
  EffectType,
  Radio,
} from "@/lib/audio";
import { isAudioFile } from "@/lib/audio/file-metadata";
import type { BrowserAudioSource } from "@/lib/audio/playback/display-audio";
import { channelEffects } from "@/lib/channel-effects";
import { createDjDeckEffectChange, getDjDeckModule } from "@/lib/dj-deck";
import { atTrack } from "@/lib/external-url/metadata-helpers";
import { useDeckAState, useDeckBState } from "@/lib/hooks/use-deck-state";
import { useDjTempo } from "@/lib/hooks/use-dj-session";
import { usePlatformMetadata } from "@/lib/hooks/use-platform-metadata";
import { useSessionRadios } from "@/lib/hooks/use-session-radios";
import { useThrottledParam } from "@/lib/hooks/use-throttled-param";
import {
  isDeviceInputMetadata,
  isFileMetadata,
  isStaticAudioMetadata,
} from "@/lib/platform-types";
import { showArrivalOn, useArrival } from "@/lib/stores/deck-arrival-store";
import { setDjError, useDjError } from "@/lib/stores/dj-runtime-store";

import { BrowserAudioForm } from "../../browser-audio-form";
import { InlineError } from "../../inline-error";
import { DeviceForm } from "../device-form";
import { DjRadioList } from "../dj-radio-list";
import { ExternalSearch } from "../external-search";
import { FileForm } from "../file-form";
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

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: deck component handles multiple render states (empty, loading, device input, streaming, platform forms)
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
  const sessionRadios = useSessionRadios((state) => state.radios);
  const searchRadios = [...radios, ...sessionRadios];
  const deck = getDjDeckModule().deck(deckId);
  const deckError = useDjError(deckId);
  const arrival = useArrival(deckId);
  const effectsTempo = useDjTempo();

  const { currentTrackIndex, metadata } = usePlatformMetadata(radio);

  // Throttle channel strip setters
  const throttledSetPan = useThrottledParam(setPan);
  const throttledSetSpeed = useThrottledParam(setSpeed);
  const throttledSetChannelFilter = useThrottledParam(setChannelFilter);
  const throttledSetEffectsDryWet = useThrottledParam(setEffectsDryWet);
  const throttledSetVolume = useThrottledParam(setVolume);

  // Effect actions
  const addEffect = (type: EffectType) =>
    deck.change(createDjDeckEffectChange(type));
  const updateEffect = (effectId: string, patch: Partial<EffectConfig>) => {
    const change = { effectId, patch, type: "update" } as const;
    if ("chains" in patch) {
      changeDjEffectWithUndo(deckId, change);
    } else {
      deck.change({ change, type: "effect" });
    }
  };
  const resetEffect = (effectId: string, patch: Partial<EffectConfig>) =>
    changeDjEffectWithUndo(deckId, { effectId, patch, type: "update" }, true);
  const removeEffect = (effectId: string) =>
    changeDjEffectWithUndo(deckId, { effectId, type: "remove" });
  const reorderEffects = (effectIds: string[]) =>
    deck.change({
      change: { effectIds, type: "reorder" },
      type: "effect",
    });
  const setChannelSelection = (selection: ChannelSelection) =>
    deck.change({ selection, type: "device-channel-selection" });

  const deckSide = deckId === "deck-a" ? "left" : "right";
  const [isChangingUrl, setIsChangingUrl] = useState(false);
  const [isPickingSource, setIsPickingSource] = useState(false);
  const [isChangingDevice, setIsChangingDevice] = useState(false);
  const [isChangingFile, setIsChangingFile] = useState(false);

  const isDeviceInput = radio?.platformMetadata?.platform === "device-input";
  const isFileSource =
    isFileMetadata(radio?.platformMetadata) ||
    isStaticAudioMetadata(radio?.platformMetadata);
  const changeSourceSearchPlatform = getChangeSourceSearchPlatform(
    radio?.platformMetadata
  );
  const effectiveMetadata = metadata || radio?.platformMetadata;
  const hasTracklist = calculateHasTracklist(effectiveMetadata);
  const streamingMeta = isStreamingMetadata(effectiveMetadata)
    ? effectiveMetadata
    : null;
  const tracks = streamingMeta?.tracks;

  // File drag-and-drop
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const fileDragCounter = useRef(0);

  /** Load a file or remote file; resolves to why it failed, or null. */
  const loadFile = async (
    intent:
      | { file: File; type: "file" }
      | { files: readonly File[]; type: "files" }
      | { type: "static-audio-url"; url: string }
  ): Promise<string | null> => {
    const result = await loadSource(intent);
    return result.type === "failed" ? result.message : null;
  };
  const handleLoadFile = (file: File) => loadFile({ file, type: "file" });
  const handleLoadFiles = (files: readonly File[]) =>
    loadFile({ files, type: "files" });
  const handleLoadRemoteUrl = (url: string) =>
    loadFile({ type: "static-audio-url", url });

  // A file dropped on the deck has no form to report to, so the mixer does.
  const handleFileDrop = useCallback(
    (file: File) => {
      loadSource({ file, type: "file" })
        .then((result) => {
          if (result.type === "failed") {
            setDjError(describeFileLoadFailure(result.message), deckId);
          }
        })
        .catch((error) => {
          console.error("[dj] Failed to load file source:", error);
        });
    },
    [deckId, loadSource]
  );

  // Native drag handlers
  const handleNativeDragOver = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) {
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }, []);

  const handleNativeDragEnter = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) {
      return;
    }
    e.preventDefault();
    fileDragCounter.current += 1;
    setIsFileDragOver(true);
  }, []);

  const handleNativeDragLeave = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) {
      return;
    }
    e.preventDefault();
    fileDragCounter.current -= 1;
    if (fileDragCounter.current <= 0) {
      fileDragCounter.current = 0;
      setIsFileDragOver(false);
    }
  }, []);

  const handleNativeDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      fileDragCounter.current = 0;
      setIsFileDragOver(false);
      const [file] = e.dataTransfer.files;
      if (file && isAudioFile(file)) {
        handleFileDrop(file);
      }
    },
    [handleFileDrop]
  );

  const handleClear = () => {
    loadSource({ autoPlay: false, radio: null, type: "track" }).catch(
      (error) => {
        console.error("[dj] Failed to clear deck source:", error);
      }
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

  const handleLoadPlatformItem = async (newRadio: Radio) => {
    await loadSource({ autoPlay: false, radio: newRadio, type: "track" });
  };

  const handleLoadDeviceInput = async (
    deviceId: string,
    deviceLabel: string
  ) => {
    await loadSource({ deviceId, deviceLabel, type: "device-input" });
    setIsChangingDevice(false);
  };

  const handleUrlChanged = async (newRadio: Radio) => {
    await handleLoadPlatformItem(newRadio);
    setIsChangingUrl(false);
  };
  const handleTempoChange = (tempo: number) => {
    channelEffects
      .setTempo("dj", tempo)
      .catch((error: unknown) =>
        console.warn(
          "[ChannelEffects] Could not reconcile Channel Effects",
          error
        )
      );
  };
  const handleCancelFileChange = () => setIsChangingFile(false);
  // Keep the change form open until the new file loads, so a failure shows
  // in the form with what the user typed still there.
  const closeFileChangeOnLoad = async (
    loading: Promise<string | null>
  ): Promise<string | null> => {
    const failure = await loading;
    if (!failure) {
      setIsChangingFile(false);
    }
    return failure;
  };
  const handleFileChanged = (file: File) =>
    closeFileChangeOnLoad(handleLoadFile(file));
  const handleRemoteUrlChanged = (url: string) =>
    closeFileChangeOnLoad(handleLoadRemoteUrl(url));
  const handleCancelUrlChange = () => setIsChangingUrl(false);
  const handleCancelDeviceChange = () => setIsChangingDevice(false);
  const handleChangeDevice = () => setIsChangingDevice(true);
  const handleToggleMute = () => {
    if (isPlaying) {
      pause();
    } else {
      play();
    }
  };
  const handleChangeSource = () => {
    if (isFileSource) {
      setIsChangingFile(true);
    } else if (changeSourceSearchPlatform) {
      setIsChangingUrl(true);
    } else {
      setIsPickingSource(true);
    }
  };
  const handleCancelPickSource = () => setIsPickingSource(false);

  // A new source arrived (from the picker or a drop): close the picker.
  // Keyed on the source's identity and the sound playing it, not the
  // record: every channel write (a fader on either deck, say) hands the
  // deck a new `radio` object. A device or shared tab keeps the deck's id
  // and has no stream URL, but every load that commits plays on a new sound.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs whenever the deck's source changes
  useEffect(() => {
    setIsPickingSource(false);
  }, [radio?.id, radio?.streamUrl, soundId]);

  // A different source replaced the one being changed (a dropped file, say):
  // close the change forms too. Moving to the next track of the same item
  // keeps the source, and the form, as they are.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs whenever the deck's source is replaced
  useEffect(() => {
    setIsChangingUrl(false);
    setIsChangingFile(false);
    setIsChangingDevice(false);
  }, [radio?.id]);

  // Beside Play it says why the deck doesn't play. While it does, it is about something else, like
  // the next track, and the seek bar stays.
  const isLive = isPlaying && !isLoading;

  // What has the focus goes away when an arrival starts or ends. The deck keeps it, so that Tab
  // goes on from there.
  const area = useRef<HTMLDivElement>(null);
  const hasFocus = useRef(false);
  const isArriving = arrival !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs whenever an arrival starts or ends
  useLayoutEffect(() => {
    if (hasFocus.current) {
      area.current?.focus();
    }
  }, [isArriving]);

  // Build the DeckContext value for child components
  const contextValue: DeckContextValue = {
    addEffect,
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
    metadata: effectiveMetadata,
    pan,
    pause,
    play,
    radio,
    removeEffect,
    reorderEffects,
    repeat,
    reset,
    resetEffect,
    seek,
    setAutoplay,
    setChannelFilter: throttledSetChannelFilter,
    setEffectsDryWet: throttledSetEffectsDryWet,
    setEffectsTempo: handleTempoChange,
    setPan: throttledSetPan,
    setRepeat,
    setSpeed: throttledSetSpeed,
    setVolume: throttledSetVolume,
    soundId,
    speed,
    tracks,
    updateEffect,
    visible,
    volume,
  };

  // Determine which content to render
  let content: React.ReactNode;
  // A loaded track or station says it beside its own Play.
  let isErrorInside = false;
  const contentKind = resolveDeckPanelContentKind(!!radio, pendingPlatform);

  if (contentKind === "pending-browser") {
    content = (
      <BrowserAudioForm
        onCancel={cancelPendingSource}
        onLoad={async (sourceUrl, deviceLabel) => {
          await loadSource({
            capture: "display",
            deviceId: "display",
            deviceLabel,
            sourceUrl,
            type: "device-input",
          });
        }}
        source={pendingPlatform as BrowserAudioSource}
      />
    );
  } else if (contentKind === "pending-device") {
    content = (
      <DeviceForm
        onCancel={cancelPendingSource}
        onLoad={handleLoadDeviceInput}
      />
    );
  } else if (contentKind === "pending-file") {
    content = (
      <FileForm
        onCancel={cancelPendingSource}
        onLoad={handleLoadFile}
        onLoadFiles={handleLoadFiles}
        onLoadUrl={handleLoadRemoteUrl}
      />
    );
  } else if (contentKind === "pending-external" && pendingPlatform) {
    const searchPlatform =
      pendingPlatform === "bandcamp" ||
      pendingPlatform === "mixcloud" ||
      pendingPlatform === "soundcloud" ||
      pendingPlatform === "youtube" ||
      pendingPlatform === "radiogarden"
        ? pendingPlatform
        : "all";
    content = (
      <ExternalSearch
        initialPlatform={searchPlatform}
        key={searchPlatform}
        onArriving={showArrivalOn(deckId)}
        onCancel={cancelPendingSource}
        onLoad={handleLoadPlatformItem}
        radios={searchRadios}
      />
    );
  } else if (contentKind === "loaded" && radio) {
    if (isChangingFile && isFileSource) {
      content = (
        <FileForm
          onCancel={handleCancelFileChange}
          onLoad={handleFileChanged}
          onLoadFiles={(files) => closeFileChangeOnLoad(handleLoadFiles(files))}
          onLoadUrl={handleRemoteUrlChanged}
        />
      );
    } else if (isPickingSource) {
      content = (
        <div className="flex h-full min-h-0 flex-col gap-2">
          <div className="flex min-h-0 flex-1 flex-col">
            <DjRadioList
              deckId={deckId}
              onSongLoaded={handleCancelPickSource}
              radios={radios}
            />
          </div>
          <div className="border-border-subtle flex justify-end border-t pt-2">
            <Button onClick={handleCancelPickSource} size="sm" variant="ghost">
              Cancel
            </Button>
          </div>
        </div>
      );
    } else if (isChangingUrl && changeSourceSearchPlatform) {
      content = (
        <ExternalSearch
          initialPlatform={changeSourceSearchPlatform}
          key={changeSourceSearchPlatform}
          onArriving={showArrivalOn(deckId)}
          onCancel={handleCancelUrlChange}
          onLoad={handleUrlChanged}
          radios={searchRadios}
        />
      );
    } else if (isChangingDevice && isDeviceInput) {
      content = (
        <DeviceForm
          onCancel={handleCancelDeviceChange}
          onLoad={handleLoadDeviceInput}
        />
      );
    } else if (isDeviceInputMetadata(radio?.platformMetadata)) {
      const deviceMeta = radio.platformMetadata;
      content = (
        <DeckProvider value={contextValue}>
          <DeviceInputContent
            channelCount={deviceMeta.channelCount ?? 2}
            channelSelection={
              deviceMeta.channelSelection ?? { left: 0, right: 1 }
            }
            deckId={deckId}
            deviceLabel={deviceMeta.deviceLabel ?? radio.name}
            isLoading={isLoading}
            isPlaying={isPlaying}
            onChangeDevice={
              deviceMeta.capture === "display"
                ? () => setIsPickingSource(true)
                : handleChangeDevice
            }
            onChannelSelectionChange={setChannelSelection}
            onClear={handleClear}
            onToggleMute={handleToggleMute}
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
  } else {
    content = (
      <DeckEmpty
        addEffect={addEffect}
        deckId={deckId}
        effects={effects}
        radios={radios}
        removeEffect={removeEffect}
        reorderEffects={reorderEffects}
        resetEffect={resetEffect}
        updateEffect={updateEffect}
      />
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: DnD drop zone for native file drag
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: DnD drop zone for native file drag
    <div
      className={cn(
        "border-border-subtle relative flex h-full min-h-0 w-full flex-col transition-colors",
        isFileDragOver ? "bg-primary/5 ring-primary/50 ring-2" : "",
        className
      )}
      onDragEnter={handleNativeDragEnter}
      onDragLeave={handleNativeDragLeave}
      onDragOver={handleNativeDragOver}
      onDrop={handleNativeDrop}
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
