import type { Radio } from "@/lib/audio";
import type { PlatformMetadata, PlatformTrack } from "@/lib/platform-types";

const COLLECTION_ITEM_TYPES: Readonly<Record<string, readonly string[]>> = {
  bandcamp: ["album", "artist", "collection"],
  mixcloud: ["playlist", "user"],
  "radio-shows": ["show"],
  soundcloud: ["playlist", "user"],
  spotify: ["album", "playlist"],
  "static-audio": ["playlist"],
  youtube: ["playlist"],
};

/**
 * Whether a platform item plays as a tracklist: albums, playlists, a station's
 * show, all that a user has. A Mixcloud show is one recording. The deck's
 * tracklist, its current track and autoplay-next all use this.
 */
export function isCollectionItem(
  platform: string,
  itemType: string | undefined
): boolean {
  return (
    itemType !== undefined &&
    (COLLECTION_ITEM_TYPES[platform]?.includes(itemType) ?? false)
  );
}

/**
 * Check if a platform item is a collection (album/playlist)
 */
export function isCollection(metadata: PlatformMetadata): boolean {
  return isCollectionItem(metadata.platform, metadata.itemType);
}

/**
 * Where `streamUrl` plays in a collection, or -1. A list can hold the same
 * song twice, so the kept position wins while its track is that song; without
 * one (a session from before it was kept), the first match is it.
 */
export function findTrackIndex(
  metadata: PlatformMetadata | undefined,
  streamUrl: string
): number {
  // A restored or imported patch is read loosely: a malformed list is none.
  if (!(
    metadata &&
    isCollection(metadata) &&
    "tracks" in metadata &&
    Array.isArray(metadata.tracks)
  )) {
    return -1;
  }
  const { currentTrackIndex = -1, tracks } = metadata;
  const hasUrl = (track: PlatformTrack) => track.streamUrl === streamUrl;
  // A YouTube track is asked for as `yt:<videoId>` even once it holds a URL.
  const hasVideo = (track: PlatformTrack) =>
    "videoId" in track && streamUrl === `yt:${track.videoId}`;
  const kept = tracks[currentTrackIndex];
  if (kept && (hasUrl(kept) || hasVideo(kept))) {
    return currentTrackIndex;
  }
  const index = tracks.findIndex(hasUrl);
  return index === -1 ? tracks.findIndex(hasVideo) : index;
}

/**
 * Get the current track index in a collection
 */
export function getCurrentTrackIndex(
  metadata: PlatformMetadata | undefined,
  currentStreamUrl: string
): number {
  return Math.max(0, findTrackIndex(metadata, currentStreamUrl));
}

/** What plays there by its own name: of an album or a folder the track that it is at. */
export function playingName({
  name,
  platformMetadata,
  streamUrl,
}: Pick<Radio, "name" | "platformMetadata" | "streamUrl">): string {
  const track =
    platformMetadata && "tracks" in platformMetadata
      ? platformMetadata.tracks?.[findTrackIndex(platformMetadata, streamUrl)]
      : undefined;
  return (track && ("title" in track ? track.title : track.name)) || name;
}

/** `radio` with `trackIndex` kept as the position it plays in its tracks. */
export function atTrack(radio: Radio, trackIndex: number): Radio {
  const metadata = radio.platformMetadata;
  return metadata && "tracks" in metadata
    ? {
        ...radio,
        platformMetadata: { ...metadata, currentTrackIndex: trackIndex },
      }
    : radio;
}
