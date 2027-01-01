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

export function isCollectionItem(
  platform: string,
  itemType: string | undefined
): boolean {
  return (
    itemType !== undefined &&
    (COLLECTION_ITEM_TYPES[platform]?.includes(itemType) ?? false)
  );
}

export function isCollection(metadata: PlatformMetadata): boolean {
  return isCollectionItem(metadata.platform, metadata.itemType);
}

export function findTrackIndex(
  metadata: PlatformMetadata | undefined,
  streamUrl: string
): number {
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
  const hasVideo = (track: PlatformTrack) =>
    "videoId" in track && streamUrl === `yt:${track.videoId}`;
  const kept = tracks[currentTrackIndex];
  if (kept && (hasUrl(kept) || hasVideo(kept))) {
    return currentTrackIndex;
  }
  const index = tracks.findIndex(hasUrl);
  return index === -1 ? tracks.findIndex(hasVideo) : index;
}

export function getCurrentTrackIndex(
  metadata: PlatformMetadata | undefined,
  currentStreamUrl: string
): number {
  return Math.max(0, findTrackIndex(metadata, currentStreamUrl));
}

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

export function atTrack(radio: Radio, trackIndex: number): Radio {
  const metadata = radio.platformMetadata;
  return metadata && "tracks" in metadata
    ? {
        ...radio,
        platformMetadata: { ...metadata, currentTrackIndex: trackIndex },
      }
    : radio;
}
