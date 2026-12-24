import { fadeOut } from "@/lib/audio";
import type { Radio } from "@/lib/audio";
import { isFileAlive } from "@/lib/audio/file-metadata";
import { localAudioUrls } from "@/lib/audio/local-audio-playlist";
import {
  DECK_A_CHANNEL_ID,
  DECK_B_CHANNEL_ID,
  getPlaybackSession,
  playbackSessionsCollection,
} from "@/lib/collections/playback-sessions";
import type { PlaybackSessionRecord } from "@/lib/collections/playback-sessions";
import { setCrossfadePosition, setMasterVolume } from "@/lib/dj-actions";
import { getDjDeckModule } from "@/lib/dj-deck.js";
import type { DeckId, DjDeckModule } from "@/lib/dj-deck.js";
import { clearDjErrorSurface } from "@/lib/dj/dj-error-surface";
import { getOutputRouting } from "@/lib/output-routing.js";
import { getDefaultPlaybackActionContext } from "@/lib/playback-action-context";
import type { PlaybackActionContext } from "@/lib/playback-action-context";
import {
  applySessionMasterVolume,
  ensureMainAudioSettingsApplied,
} from "@/lib/playback-actions-shared";
import { resetPlaybackChannelRuntime } from "@/lib/stores/playback-runtime-store";

import {
  cleanupOrphanedSounds,
  getRuntimeSoundIds,
} from "./mode-lifecycle-cleanup.js";

type FadeOutSound = (
  soundId: string,
  durationMs: number,
  stopAfter: boolean
) => Promise<void>;

type CreateDjModeLifecycleWorkflowOptions = {
  ctx?: PlaybackActionContext;
  decks?: DjDeckModule;
  fadeOutDurationMs?: number;
  fadeOutSound?: FadeOutSound;
};

export type DjModeLifecycleWorkflow = {
  activate: () => Promise<void>;
  deactivate: () => Promise<void>;
};

const DJ_MODE_FADE_OUT_DURATION_MS = 150;
const DJ_DECK_CHANNEL_IDS = [DECK_A_CHANNEL_ID, DECK_B_CHANNEL_ID] as const;

async function fadeOutSoundIds(
  soundIds: string[],
  fadeOutSound: FadeOutSound,
  durationMs: number
): Promise<void> {
  await Promise.all(
    soundIds.map((soundId) => fadeOutSound(soundId, durationMs, true))
  );
}

function getDjRuntimeCleanupChannelIds(): string[] {
  const persistedChannelIds =
    getPlaybackSession("dj")?.channels.map((channel) => channel.id) ?? [];
  return [...new Set([...persistedChannelIds, ...DJ_DECK_CHANNEL_IDS])];
}

async function getReadyDjPlaybackSession(): Promise<PlaybackSessionRecord> {
  await playbackSessionsCollection.stateWhenReady();
  const session = getPlaybackSession("dj");
  if (!session) {
    throw new Error("DJ playback session is not ready");
  }
  return session;
}

async function prepareReadyDjPlaybackSession(
  ctx: PlaybackActionContext
): Promise<PlaybackSessionRecord> {
  const session = await getReadyDjPlaybackSession();
  await ensureMainAudioSettingsApplied(ctx);
  return session;
}

async function restoreDjDeckRadio(
  deckId: DeckId,
  radio: Radio | null,
  decks: DjDeckModule
): Promise<void> {
  if (!radio) {
    return;
  }

  // A picked file or folder's object URLs die with a reload.
  if (!localAudioUrls(radio).every(isFileAlive)) {
    await decks.deck(deckId).load({ radio: null, type: "radio" });
    return;
  }

  await decks.deck(deckId).load({ radio, type: "radio" });
}

async function activateDjMode(
  ctx: PlaybackActionContext,
  decks: DjDeckModule
): Promise<void> {
  const session = await prepareReadyDjPlaybackSession(ctx);
  clearDjErrorSurface();
  applySessionMasterVolume("dj", ctx);
  (ctx.getMainOutputRouter() ?? getOutputRouting()).setHeadphoneVolume(
    session.headphoneVolume
  );
  const deckA = session.channels.find(
    (channel) => channel.id === DECK_A_CHANNEL_ID
  );
  const deckB = session.channels.find(
    (channel) => channel.id === DECK_B_CHANNEL_ID
  );

  await restoreDjDeckRadio(DECK_A_CHANNEL_ID, deckA?.radio ?? null, decks);
  await restoreDjDeckRadio(DECK_B_CHANNEL_ID, deckB?.radio ?? null, decks);

  setMasterVolume(session.masterVolume, ctx);
  setCrossfadePosition(session.crossfadePosition, ctx);
}

async function deactivateDjMode(
  ctx: PlaybackActionContext,
  decks: DjDeckModule,
  fadeOutSound: FadeOutSound,
  fadeOutDurationMs: number
): Promise<void> {
  const channelIds = getDjRuntimeCleanupChannelIds();
  const soundIds = getRuntimeSoundIds(channelIds);
  await fadeOutSoundIds(soundIds, fadeOutSound, fadeOutDurationMs);
  decks.deactivate();
  for (const channelId of channelIds) {
    resetPlaybackChannelRuntime(channelId);
  }
  clearDjErrorSurface();
  cleanupOrphanedSounds(soundIds, ctx, "dj");
}

export function createDjModeLifecycleWorkflow({
  ctx = getDefaultPlaybackActionContext(),
  decks = getDjDeckModule(ctx),
  fadeOutDurationMs = DJ_MODE_FADE_OUT_DURATION_MS,
  fadeOutSound = fadeOut,
}: CreateDjModeLifecycleWorkflowOptions = {}): DjModeLifecycleWorkflow {
  return {
    activate: () => activateDjMode(ctx, decks),
    deactivate: () =>
      deactivateDjMode(ctx, decks, fadeOutSound, fadeOutDurationMs),
  };
}
