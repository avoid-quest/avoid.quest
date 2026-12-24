/**
 * DJ Audio Actions Module
 *
 * This module provides audio-related actions for the DJ player.
 * It uses TanStack DB collections for persisted state and
 * TanStack Store for runtime state.
 */

import { Effect } from "effect";

import { createAudioEngineFacade, getAudioContext } from "@/lib/audio";
import type { AudioManager } from "@/lib/audio";
import { channelEffects } from "@/lib/channel-effects.js";
import { calculateDjCrossfadeVolumes } from "@/lib/dj-crossfade.js";
import { getDjDeckModule } from "@/lib/dj-deck.js";
import type { DeckId } from "@/lib/dj-deck.js";
import { createDjOutputDeviceActions } from "@/lib/dj-output-device-actions.js";
import {
  clearDjOutputError,
  reportDjOutputError,
} from "@/lib/dj/dj-error-surface";
import {
  getDeckA,
  getDeckB,
  getMixer,
  updateMixer,
} from "@/lib/hooks/use-dj-state";
import { onPlayer } from "@/lib/on-player/current";
import { getOutputRouting } from "@/lib/output-routing.js";
import type {
  MainOutputRoutingSettings,
  OutputRoutingSettings,
} from "@/lib/output-routing.js";
import { getDefaultPlaybackActionContext } from "@/lib/playback-action-context";
import type { PlaybackActionContext } from "@/lib/playback-action-context";
import { getSinglePlayback } from "@/lib/single-playback";
import {
  getDeckARuntime,
  getDeckBRuntime,
} from "@/lib/stores/dj-runtime-store";

const getAudioManager = (): AudioManager => {
  if (typeof window === "undefined") {
    throw new Error("AudioManager can only be used in browser environment");
  }
  return getDefaultPlaybackActionContext().audio;
};

const getAudioEngine = () => createAudioEngineFacade(getAudioManager());

async function applyOutputSettings(patch: Partial<OutputRoutingSettings> = {}) {
  clearDjOutputError();
  if (onPlayer.setSpeakers) {
    return await onPlayer.setSpeakers(patch);
  }
  try {
    return await getOutputRouting().applySettings(patch);
  } catch (error) {
    reportDjOutputError(error);
    throw error;
  }
}

async function applyMainOutputSettings(
  patch: Partial<MainOutputRoutingSettings>
) {
  clearDjOutputError();
  if (onPlayer.setSpeakers) {
    return await onPlayer.setSpeakers(patch);
  }
  try {
    return await getOutputRouting().applyMainSettings(patch);
  } catch (error) {
    reportDjOutputError(error);
    throw error;
  }
}

function getOutputDeviceActions() {
  return createDjOutputDeviceActions({
    disableCueDecks: () => {
      setDeckCueEnabled("deck-a", false);
      setDeckCueEnabled("deck-b", false);
    },
    reconcileSingleRouting: () => getSinglePlayback().reconcileRouting(),
    routing: {
      applyMainSettings: applyMainOutputSettings,
      applySettings: applyOutputSettings,
    },
  });
}

export async function applyMainOutputDevice(deviceId: string): Promise<void> {
  await getOutputDeviceActions().applyMainOutputDevice(deviceId);
}

export async function applyCueOutputDevice(
  deviceId: string | null
): Promise<void> {
  await getOutputDeviceActions().applyCueOutputDevice(deviceId);
}

function setDeckCueEnabled(deckId: DeckId, enabled: boolean): void {
  getDjDeckModule().deck(deckId).change({ enabled, type: "cue" });
}

export function setHeadphoneVolume(volume: number): void {
  const clampedVolume = Math.max(0, Math.min(1, volume));
  if (onPlayer.player) {
    onPlayer.player.set("cue:volume", clampedVolume);
    return;
  }
  updateMixer(
    (draft) => {
      draft.headphoneVolume = clampedVolume;
    },
    () =>
      getOutputRouting().setHeadphoneVolume(getMixer()?.headphoneVolume ?? 1)
  );
}

export async function setMainOutputDelay(ms: number): Promise<void> {
  await applyMainOutputSettings({ mainDelayMs: ms });
  await getSinglePlayback().reconcileRouting();
}

export async function setCueOutputDelay(ms: number): Promise<void> {
  await applyOutputSettings({ cueDelayMs: ms });
}

/** The context that plays now. */
async function getPlayingContext(): Promise<AudioContext> {
  const { player } = onPlayer;
  // Single plays without one, and mustn't get one only to be measured.
  return player?.mix.channels.room
    ? (await Effect.runPromise(player.tap("room"))).context
    : getAudioContext();
}

async function detectSystemLatency(): Promise<number | null> {
  const context = await getPlayingContext();
  const latencyMs = Math.round(
    ((context.outputLatency ?? 0) + (context.baseLatency ?? 0)) * 1000
  );
  return latencyMs === 0 ? null : latencyMs;
}

export async function autoCompensateLatency(): Promise<number | null> {
  const latency = await detectSystemLatency();
  if (latency !== null) {
    await applyMainOutputSettings({ mainDelayMs: latency });
    await getSinglePlayback().reconcileRouting();
  }
  return latency;
}

// Apply crossfade based on current mixer position
function applyCrossfade(ctx = getDefaultPlaybackActionContext()) {
  if (typeof window === "undefined") {
    return;
  }

  const deckA = getDeckA();
  const deckB = getDeckB();
  const mixer = getMixer();
  const runtimeA = getDeckARuntime();
  const runtimeB = getDeckBRuntime();

  if (!(deckA && deckB && mixer)) {
    return;
  }

  const { crossfadePosition } = mixer;

  const [leftFinalVol, rightFinalVol] = calculateDjCrossfadeVolumes(
    crossfadePosition,
    deckA.volume,
    deckB.volume
  );

  if (runtimeA.soundId) {
    ctx.audioEngine.volume.setChannelVolume(runtimeA.soundId, leftFinalVol);
  }
  if (runtimeB.soundId) {
    ctx.audioEngine.volume.setChannelVolume(runtimeB.soundId, rightFinalVol);
  }
}

// Mixer actions
export function setCrossfadePosition(
  position: number,
  ctx = getDefaultPlaybackActionContext()
) {
  if (onPlayer.player) {
    onPlayer.player.set("crossfader", position);
    return;
  }
  updateMixer(
    (draft) => {
      draft.crossfadePosition = position;
    },
    () => applyCrossfade(ctx)
  );
}

export function setMasterVolume(volume: number, ctx?: PlaybackActionContext) {
  if (onPlayer.player) {
    onPlayer.player.set("main:volume", volume);
    // The way past the main delay, for a microphone.
    onPlayer.player.set("direct:volume", volume);
    return;
  }
  const engine = ctx?.audioEngine ?? getAudioEngine();
  updateMixer(
    (draft) => {
      draft.masterVolume = volume;
    },
    () => engine.volume.setMasterVolume(getMixer()?.masterVolume ?? 1)
  );
}

/** Beats a minute, for the effects that keep time. */
export function setDjTempo(tempo: number): void {
  if (onPlayer.player) {
    onPlayer.player.set("tempo", tempo);
    return;
  }
  channelEffects
    .setTempo("dj", tempo)
    .catch((error: unknown) =>
      console.warn(
        "[ChannelEffects] Could not reconcile Channel Effects",
        error
      )
    );
}
