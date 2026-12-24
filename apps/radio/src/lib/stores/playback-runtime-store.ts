import { Store, shallow, useStore } from "@tanstack/react-store";

import type { AudioError } from "@/lib/audio";
import type { PlaybackChannelRecord } from "@/lib/collections/playback-sessions";

export type ChannelRuntimeState = {
  soundId: string | null;
  isPlaying: boolean;
  isLoading: boolean;
  isBuffering: boolean;
  /** It played to its end, and nothing of its own follows. */
  hasEnded: boolean;
  /** Its server says that it is a station, whatever its address looks like. */
  isStation?: boolean;
  error: AudioError | null;
  /** What Single has on this page, on kit's player: what is saved may be another tab's by now. */
  here?: Pick<PlaybackChannelRecord, "muted" | "radio" | "volume">;
};

type PlaybackRuntimeState = {
  channels: Record<string, ChannelRuntimeState>;
};

export const initialChannelRuntimeState: ChannelRuntimeState = {
  error: null,
  hasEnded: false,
  isBuffering: false,
  isLoading: false,
  isPlaying: false,
  soundId: null,
};

export const playbackRuntimeStore = new Store<PlaybackRuntimeState>({
  channels: {},
});

export function usePlaybackChannelRuntimeView(channelId: string) {
  return useStore(
    playbackRuntimeStore,
    (state) => state.channels[channelId] ?? initialChannelRuntimeState,
    shallow
  );
}

/** The sound a channel plays, or `null` while none does. */
export function usePlayingSound(channelId: string): string | null {
  const { isLoading, isPlaying, soundId } =
    usePlaybackChannelRuntimeView(channelId);
  return isPlaying && !isLoading ? soundId : null;
}

export function getPlaybackChannelRuntime(
  channelId: string
): ChannelRuntimeState {
  return (
    playbackRuntimeStore.state.channels[channelId] ?? initialChannelRuntimeState
  );
}

export function getPlaybackRuntimeChannelIds(): string[] {
  return Object.keys(playbackRuntimeStore.state.channels);
}

export function setPlaybackChannelRuntime(
  channelId: string,
  updater: (state: ChannelRuntimeState) => Partial<ChannelRuntimeState>
): void {
  playbackRuntimeStore.setState((state) => {
    const current = state.channels[channelId] ?? initialChannelRuntimeState;
    const nextChannel = {
      ...current,
      ...updater(current),
    };
    return {
      ...state,
      channels: {
        ...state.channels,
        [channelId]: nextChannel,
      },
    };
  });
}

export function setPlaybackChannelSoundId(
  channelId: string,
  soundId: string | null
): void {
  setPlaybackChannelRuntime(channelId, () => ({ soundId }));
}

export function resetPlaybackChannelRuntime(channelId: string): void {
  playbackRuntimeStore.setState((state) => {
    const nextChannels = { ...state.channels };
    delete nextChannels[channelId];
    return {
      ...state,
      channels: nextChannels,
    };
  });
}

export function resetPlaybackRuntimeForChannels(channelIds: string[]): void {
  for (const channelId of channelIds) {
    resetPlaybackChannelRuntime(channelId);
  }
}

export function resetAllPlaybackRuntime(): void {
  playbackRuntimeStore.setState(() => ({
    channels: {},
  }));
}
