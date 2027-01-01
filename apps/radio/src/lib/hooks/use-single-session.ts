import { useCallback, useEffect, useMemo } from "react";
import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import {
  playbackSessionsCollection,
  SINGLE_ACTIVE_CHANNEL_ID,
} from "@/lib/collections/playback-sessions";
import type { PlaybackSessionRecord } from "@/lib/collections/playback-sessions";
import { createCollectionSelector } from "@/lib/hooks/collection-selector";
import { useAllRadios } from "@/lib/hooks/use-radios";
import { useSessionRadios } from "@/lib/hooks/use-session-radios";
import { reportFirstFailureOf } from "@/lib/report-failure";
import { getSinglePlayback } from "@/lib/single-playback";
import type { SingleSelectionFailure } from "@/lib/single-playback";
import { findLiveStation } from "@/lib/stations/external-station-workflow";
import { usePlaybackChannelRuntimeView } from "@/lib/stores/playback-runtime-store";

const useSessions = createCollectionSelector(playbackSessionsCollection);

const useSingleSessionRecord = (): PlaybackSessionRecord | undefined =>
  useSessions((rows) => rows.get("single"));

function notifySwitchFailed(failure: SingleSelectionFailure) {
  toast.error(`Couldn't play "${failure.station.name}"`, {
    description: failure.message,
  });
}

export function useSingleSession() {
  const playback = getSinglePlayback();
  const session = useSingleSessionRecord();
  const savedRadios = useAllRadios();
  const sessionRadios = useSessionRadios();
  const activeChannelId = session?.activeChannelId;
  const activeRuntime = usePlaybackChannelRuntimeView(SINGLE_ACTIVE_CHANNEL_ID);
  const activeChannel =
    activeRuntime.here ??
    session?.channels.find((channel) => channel.id === activeChannelId);

  const storedRadio = activeChannel?.radio ?? null;
  const liveRadio =
    storedRadio && savedRadios.isReady
      ? (findLiveStation(
          [...sessionRadios, ...(savedRadios.data ?? [])],
          storedRadio
        ) ?? null)
      : null;
  const currentRadio = liveRadio ?? storedRadio;
  const volume = activeChannel?.volume ?? 1;
  const isMuted = Boolean(activeChannel?.muted) || volume <= 0;
  const error = activeRuntime.error?.message ?? null;

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the player, which has a Station that was edited, saved or deleted since
  useEffect(() => {
    if (!(storedRadio && savedRadios.isReady)) {
      return;
    }
    const tell = () =>
      liveRadio
        ? playback.rebindStation(liveRadio)
        : playback.releaseStation(storedRadio);
    const turn = setTimeout(() => {
      tell().catch(reportFirstFailureOf("followStation"));
    }, 0);
    return () => clearTimeout(turn);
  }, [liveRadio, playback, savedRadios.isReady, storedRadio]);

  const selectRadio = useCallback(
    (radio: Radio) =>
      playback.selectStation(radio, { onSwitchFailed: notifySwitchFailed }),
    [playback]
  );

  const playRadio = useCallback(
    (radio: Radio) =>
      playback.selectStation(radio, {
        onSwitchFailed: notifySwitchFailed,
        play: true,
      }),
    [playback]
  );

  const togglePlayPause = useCallback(() => playback.toggle(), [playback]);

  const play = useCallback(() => playback.setPlaying(true), [playback]);

  const pause = useCallback(() => playback.setPlaying(false), [playback]);

  const stop = pause;

  const setVolume = useCallback(
    (nextVolume: number) => playback.setVolume(nextVolume),
    [playback]
  );

  const seek = useCallback(
    (position: number) => playback.seek(position),
    [playback]
  );

  const toggleMute = useCallback(() => playback.toggleMute(), [playback]);

  return useMemo(
    () => ({
      currentRadio,
      error,
      isBuffering: activeRuntime.isBuffering,
      isLoading: activeRuntime.isLoading,
      isMuted,
      isPlaying: activeRuntime.isPlaying,
      pause,
      play,
      playRadio,
      seek,
      selectRadio,
      session,
      setVolume,
      soundId: activeRuntime.soundId,
      stop,
      toggleMute,
      togglePlayPause,
      volume,
    }),
    [
      activeRuntime.isBuffering,
      activeRuntime.isLoading,
      activeRuntime.isPlaying,
      activeRuntime.soundId,
      currentRadio,
      error,
      isMuted,
      pause,
      play,
      playRadio,
      seek,
      selectRadio,
      session,
      setVolume,
      stop,
      toggleMute,
      togglePlayPause,
      volume,
    ]
  );
}
