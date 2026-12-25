import { isCollection } from "@/lib/external-url/metadata-helpers";
import type {
  BandcampMetadata,
  MixcloudMetadata,
  Platform,
  PlatformMetadata,
  RadioShowsMetadata,
  SoundCloudMetadata,
  SpotifyMetadata,
  StaticAudioMetadata,
  YouTubeMetadata,
} from "@/lib/platform-types";

export type DeckPanelContentKind =
  | "empty"
  | "loaded"
  | "pending-browser"
  | "pending-device"
  | "pending-external"
  | "pending-file";

export function resolveDeckPanelContentKind(
  hasRadio: boolean,
  pendingPlatform?: Platform
): DeckPanelContentKind {
  if (pendingPlatform === "browser-audio") {
    return "pending-browser";
  }
  if (pendingPlatform === "device-input") {
    return "pending-device";
  }
  if (pendingPlatform === "local-file" || pendingPlatform === "static-audio") {
    return "pending-file";
  }
  if (
    pendingPlatform === "external" ||
    pendingPlatform === "bandcamp" ||
    pendingPlatform === "mixcloud" ||
    pendingPlatform === "radio-shows" ||
    pendingPlatform === "soundcloud" ||
    pendingPlatform === "youtube" ||
    pendingPlatform === "radiogarden"
  ) {
    return "pending-external";
  }
  return hasRadio ? "loaded" : "empty";
}

/** Metadata that can list tracks. */
export function isStreamingMetadata(
  metadata?: PlatformMetadata
): metadata is
  | BandcampMetadata
  | MixcloudMetadata
  | RadioShowsMetadata
  | SoundCloudMetadata
  | SpotifyMetadata
  | StaticAudioMetadata
  | YouTubeMetadata {
  return (
    metadata !== undefined &&
    (metadata.platform === "bandcamp" ||
      metadata.platform === "mixcloud" ||
      metadata.platform === "radio-shows" ||
      metadata.platform === "soundcloud" ||
      metadata.platform === "spotify" ||
      metadata.platform === "static-audio" ||
      metadata.platform === "youtube")
  );
}

export function calculateHasTracklist(metadata?: PlatformMetadata): boolean {
  return (
    isStreamingMetadata(metadata) &&
    Boolean(metadata.tracks && metadata.tracks.length > 0) &&
    isCollection(metadata)
  );
}

/**
 * The search "Change source" opens for a loaded item, or null when it should
 * open the Stations picker instead (stations, directory stations, devices).
 * Spotify has no search of its own: every platform's opens, where another
 * Spotify link can be pasted.
 */
export function getChangeSourceSearchPlatform(
  metadata?: PlatformMetadata
):
  | "all"
  | "bandcamp"
  | "mixcloud"
  | "radio-shows"
  | "soundcloud"
  | "youtube"
  | null {
  const platform = metadata?.platform;
  if (platform === "spotify") {
    return "all";
  }
  return platform === "bandcamp" ||
    platform === "mixcloud" ||
    platform === "radio-shows" ||
    platform === "soundcloud" ||
    platform === "youtube"
    ? platform
    : null;
}
