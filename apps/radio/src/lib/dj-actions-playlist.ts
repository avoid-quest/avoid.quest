import type { Radio } from "@/lib/audio";
import { inferStreamFormat } from "@/lib/audio/playback/stream-format";
import type { StreamFormat } from "@/lib/audio/playback/stream-format";
import { validatePlaybackStreamUrl } from "@/lib/audio/playback/url-validation";
import {
  findTrackIndex,
  isCollectionItem,
} from "@/lib/external-url/metadata-helpers";

type PlaylistTrack = {
  format?: StreamFormat;
  streamUrl: string;
  videoId?: string;
};

type NextTrack = {
  streamFormat: StreamFormat;
  streamUrl: string;
  trackIndex: number;
};

function getTrackStreamUrl(track: PlaylistTrack, platform: string): string {
  if (track.streamUrl) {
    const validation = validatePlaybackStreamUrl(track.streamUrl);
    if (validation.ok) {
      return validation.normalizedUrl;
    }
  }

  if (platform === "youtube" && "videoId" in track && track.videoId) {
    const lazyUrl = `yt:${track.videoId}`;
    const validation = validatePlaybackStreamUrl(lazyUrl);
    return validation.ok ? validation.normalizedUrl : "";
  }

  return "";
}

function findPlayableTrackStreamUrl(
  tracks: PlaylistTrack[],
  platform: string,
  startIndex: number
): NextTrack | null {
  for (let index = startIndex; index < tracks.length; index += 1) {
    const track = tracks[index];
    if (!track) {
      continue;
    }

    const streamUrl = getTrackStreamUrl(track, platform);
    if (streamUrl) {
      return {
        streamFormat: track.format ?? inferStreamFormat(streamUrl),
        streamUrl,
        trackIndex: index,
      };
    }
  }

  return null;
}

const findNextTrack = (radio: Radio | null): NextTrack | null => {
  if (
    !radio?.platformMetadata ||
    radio.platformMetadata.platform === "device-input" ||
    radio.platformMetadata.platform === "local-file"
  ) {
    return null;
  }

  const { platformMetadata } = radio;
  if (!("tracks" in platformMetadata && platformMetadata.tracks)) {
    return null;
  }

  const { tracks, platform, itemType } = platformMetadata;
  if (!isCollectionItem(platform, itemType) || tracks.length === 0) {
    return null;
  }

  return findPlayableTrackStreamUrl(
    tracks,
    platform,
    findTrackIndex(platformMetadata, radio.streamUrl) + 1
  );
};

export { findNextTrack };
