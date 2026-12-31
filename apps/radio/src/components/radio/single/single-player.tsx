/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { Suspense, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { LazyBoundary, lazyWithRetry } from "@/components/lazy-recovery";
import type { Radio } from "@/lib/audio";
import { isMediaVolumeLocked } from "@/lib/audio/playback/media-element-volume-control";
import { whyNotSaved } from "@/lib/browser-storage";
import { shouldUseNativeSinglePlayback } from "@/lib/collections/settings";
import { detectPlatformFromUrl } from "@/lib/external-url/detect";
import { validateRadioForMode } from "@/lib/external-url/utils";
import { createDiscoveredStationActions } from "@/lib/hooks/use-discovered-station-actions";
import { useMediaSession } from "@/lib/hooks/use-media-session";
import { useRadioMetadata } from "@/lib/hooks/use-radio-metadata";
import { deleteRadio } from "@/lib/hooks/use-radios";
import {
  isSessionRadio,
  removeSessionRadio,
  useSessionRadios,
} from "@/lib/hooks/use-session-radios";
import { useAudioSettings } from "@/lib/hooks/use-settings";
import { useSingleSession } from "@/lib/hooks/use-single-session";
import { loadPlatforms } from "@/lib/later";

import { RadioItemActions } from "../radio-item-actions";
import { RadioNowPlayingAnnouncement } from "../radio-now-playing";
import { RadioSearchBar } from "../radio-search-bar";
import {
  MobileNowPlayingPanel,
  NowPlayingPanel,
} from "./single-player-now-playing";
import { StationList } from "./single-player-station-list";
import { useFirstScreenTakeover } from "./use-first-screen-takeover";

const loadLinks = () => import("@/lib/node-source-loaders");

const loadRadioDialog = () => import("../../settings/radio-dialog");
const RadioDialog = lazyWithRetry(() =>
  loadRadioDialog().then((module) => ({ default: module.RadioDialog }))
);
const loadConfirmDelete = () => import("../confirm-delete-dialog");
const ConfirmDeleteDialog = lazyWithRetry(() =>
  loadConfirmDelete().then((module) => ({
    default: module.ConfirmDeleteDialog,
  }))
);

/**
 * A station's menu opens both dialogs, so they load as somebody reaches for one. The menus are drawn
 * by shared components, so the player listens for their keyboard and pointer triggers.
 */
function prefetchStationDialogsOnIntent(event: React.SyntheticEvent) {
  if (
    event.target instanceof Element &&
    event.target.closest('[aria-haspopup="menu"]')
  ) {
    loadRadioDialog()
      .then(({ preloadRadioForm }) => preloadRadioForm())
      .catch(() => undefined);
    loadConfirmDelete().catch(() => undefined);
  }
}

type SinglePlayerProps = {
  radios?: Radio[];
};

async function handleToggleRadio(_radio: Radio, _enabled: boolean) {
  // Handled by RadioItemActions. Hiding the current Station keeps it playing;
  // the panel shows its live record, so its menu then offers Show.
}

/** Space toggles playback unless the key already activates something else. */
const SPACE_SHORTCUT_IGNORED_TARGETS =
  "input, textarea, select, button, a, summary, [role=slider], [role=menuitem], [role=option], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=combobox], [role=dialog], [role=menu]";

export function SinglePlayer({ radios }: SinglePlayerProps) {
  const {
    currentRadio,
    isPlaying,
    isLoading,
    isBuffering,
    isMuted,
    error,
    volume,
    play,
    playRadio,
    seek,
    selectRadio,
    togglePlayPause,
    setVolume,
    soundId,
    toggleMute,
  } = useSingleSession();
  const playingSoundId = isPlaying && !isLoading ? soundId : null;
  const audioSettings = useAudioSettings();
  // iOS ignores media volume, so native Single plays at device volume.
  const deviceVolume =
    shouldUseNativeSinglePlayback(audioSettings) && isMediaVolumeLocked();

  const { metadata } = useRadioMetadata({
    // The tab's title and the lock screen show the song.
    background: true,
    poll: isPlaying && !isLoading,
    radio: currentRadio,
  });

  useMediaSession({
    isPlaying,
    metadata,
    mode: "single",
    radio: currentRadio,
  });

  const sessionRadios = useSessionRadios();
  const hasPlatformStation = [
    currentRadio,
    ...sessionRadios,
    ...(radios ?? []),
  ].some((radio) => radio?.platformMetadata);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the code for platforms: a station's address is asked for at the tap, by what is there by then
  useEffect(() => {
    if (hasPlatformStation) {
      loadPlatforms().catch(() => undefined);
    }
  }, [hasPlatformStation]);
  // A search pick means "listen to it", so it plays even when paused.
  const { saveDiscoveredStation, selectDiscoveredStation } =
    createDiscoveredStationActions(playRadio);
  /** A pasted link: a past show, or the stream of a station. */
  const loadStation = async (url: string, signal: AbortSignal) => {
    const { loadSourceUrl, loadStreamStation } = await loadLinks();
    const isCurrent = () => !signal.aborted;
    const loaded = detectPlatformFromUrl(url)
      ? await loadSourceUrl(url)
      : await loadStreamStation(url, { isCurrent });
    if (signal.aborted) {
      return null;
    }
    if ("error" in loaded) {
      return loaded.error;
    }
    validateRadioForMode(loaded.radio, "single");
    selectDiscoveredStation(loaded.radio);
    return null;
  };

  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedRadio, setSelectedRadio] = useState<Radio | undefined>();
  const [deleteConfirm, setDeleteConfirm] = useState<Radio | null>(null);
  const player = useRef<HTMLDivElement>(null);
  const { isSearching, isStartingPressed, query } = useFirstScreenTakeover({
    play,
    player,
    selectRadio,
    stations: [...sessionRadios, ...(radios ?? [])],
  });

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the player: with nothing selected (cold start, or the station was deleted) it gets the first station, paused
  useEffect(() => {
    const [first] = radios ?? [];
    if (!currentRadio && first && !isStartingPressed.current) {
      void selectRadio(first);
    }
  }, [currentRadio, isStartingPressed, radios, selectRadio]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the Space key, which plays and pauses from anywhere on the page
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== " " ||
        event.repeat ||
        event.defaultPrevented ||
        !currentRadio
      ) {
        return;
      }
      const { target } = event;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest(SPACE_SHORTCUT_IGNORED_TARGETS))
      ) {
        return;
      }
      event.preventDefault();
      togglePlayPause();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentRadio, togglePlayPause]);

  const handleEditRadio = (radio: Radio) => {
    setSelectedRadio(radio);
    setDialogOpen(true);
  };

  const handleDeleteRadio = (radio: Radio) => {
    if (isSessionRadio(radio)) {
      if (radio.id) {
        removeSessionRadio(radio.id);
        toast.success(`Removed "${radio.name}"`);
      }
      return;
    }
    setDeleteConfirm(radio);
  };

  const handleSaveSessionRadio = (radio: Radio) => {
    saveDiscoveredStation(radio);
  };

  const confirmDelete = () => {
    if (!deleteConfirm?.id) {
      return;
    }
    try {
      deleteRadio(String(deleteConfirm.id));
      toast.success(`Deleted "${deleteConfirm.name}"`);
      setDeleteConfirm(null);
    } catch (refusal) {
      toast.error(whyNotSaved(refusal, "Couldn't delete station"));
    }
  };

  const handleVolumeChange = (newVolume: number) => {
    setVolume(newVolume);
  };
  const handleCancelDelete = () => setDeleteConfirm(null);
  const currentRadioActions = currentRadio ? (
    <RadioItemActions
      hasSongList
      onDelete={handleDeleteRadio}
      onEdit={handleEditRadio}
      onSave={handleSaveSessionRadio}
      onToggle={handleToggleRadio}
      radio={currentRadio}
      song={{ place: "single", soundId: playingSoundId }}
    />
  ) : null;

  return (
    <>
      {currentRadio ? (
        <RadioNowPlayingAnnouncement metadata={metadata} radio={currentRadio} />
      ) : null}
      <div
        className="mx-auto flex h-full min-h-0 w-full max-w-5xl flex-col px-3 py-3 lg:flex-row"
        onFocusCapture={prefetchStationDialogsOnIntent}
        onPointerOverCapture={prefetchStationDialogsOnIntent}
        ref={player}
      >
        <div className="border-border-subtle bg-card/50 flex h-full min-h-0 w-full flex-col overflow-hidden rounded-lg border lg:flex-row sm:[@media(max-height:600px)]:flex-row">
          <MobileNowPlayingPanel
            actions={currentRadioActions}
            deviceVolume={deviceVolume}
            error={error}
            isBuffering={isBuffering}
            isLoading={isLoading}
            isMuted={isMuted}
            isPlaying={isPlaying}
            metadata={metadata}
            onMuteToggle={toggleMute}
            onPlayPause={togglePlayPause}
            onSeek={seek}
            onVolumeChange={handleVolumeChange}
            radio={currentRadio}
            soundId={soundId}
            volume={volume}
          />

          <StationList
            currentRadioId={currentRadio?.id}
            isPlaying={isPlaying && !isLoading && !isBuffering}
            onDelete={handleDeleteRadio}
            onEdit={handleEditRadio}
            onSave={handleSaveSessionRadio}
            onSelect={selectRadio}
            onToggle={handleToggleRadio}
            onTogglePlayPause={togglePlayPause}
            radios={radios}
            searchBar={
              <RadioSearchBar
                initialQuery={query}
                isInitiallyFocused={isSearching}
                onSaveDiscovered={saveDiscoveredStation}
                onSelectDiscovered={selectDiscoveredStation}
                onSelectLocal={playRadio}
                onSubmitUrl={loadStation}
                playsShows
                radios={radios ?? []}
              />
            }
            sessionRadios={sessionRadios}
            soundId={playingSoundId}
          />

          <div className="relative hidden min-h-0 flex-1 items-center justify-center p-6 lg:flex">
            <NowPlayingPanel
              actions={currentRadioActions}
              deviceVolume={deviceVolume}
              error={error}
              isBuffering={isBuffering}
              isLoading={isLoading}
              isMuted={isMuted}
              isPlaying={isPlaying}
              metadata={metadata}
              onMuteToggle={toggleMute}
              onPlayPause={togglePlayPause}
              onSeek={seek}
              onVolumeChange={handleVolumeChange}
              radio={currentRadio}
              soundId={soundId}
              volume={volume}
            />
          </div>
        </div>
      </div>

      <LazyBoundary label="station details">
        <Suspense fallback={null}>
          {selectedRadio ? (
            <RadioDialog
              mode="edit"
              onOpenChange={setDialogOpen}
              open={dialogOpen}
              radio={selectedRadio}
            />
          ) : null}
        </Suspense>
      </LazyBoundary>
      <LazyBoundary label="delete dialog">
        <Suspense fallback={null}>
          {deleteConfirm ? (
            <ConfirmDeleteDialog
              onCancel={handleCancelDelete}
              onConfirm={confirmDelete}
              radio={deleteConfirm}
            />
          ) : null}
        </Suspense>
      </LazyBoundary>
    </>
  );
}
