import { resolveAny } from "@avoid.quest/sources";
import type {
  Collection,
  Media,
  MediaDelivery,
  SourceError,
  SourceItem,
} from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Radio } from "@avoid.quest/sources/radio";
import { RadioGarden } from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { parseYouTubeUrl, YouTube } from "@avoid.quest/sources/youtube";
import {
  getFilenameFromUrl,
  isPlaylistUrl,
  isStaticAudioUrl,
  validatePublicStaticAudioUrl,
} from "@avoid.quest/url-policy/static-audio";
import type { PublicStaticAudioUrlFailure } from "@avoid.quest/url-policy/static-audio";
import { Effect, Result } from "effect";

import { runtime } from "../runtime.js";
import type { QueueTrack } from "./queue.js";

const RESOLVABLE_SOURCES = [
  Bandcamp,
  SoundCloud,
  Mixcloud,
  YouTube,
  RadioGarden,
  Radio,
] as const;

const STATIC_AUDIO_VALIDATION_MESSAGES = {
  "hostname-resolution-failed": "Failed to resolve direct audio host.",
  "internal-address": "Direct audio URLs cannot point to internal addresses.",
  "invalid-protocol": "Direct audio URLs must use HTTP or HTTPS.",
  "invalid-url": "Invalid direct audio URL.",
  "unsupported-url":
    "Direct audio URL must point to a supported audio file or playlist.",
} as const satisfies Record<PublicStaticAudioUrlFailure, string>;

const STATIC_AUDIO_PLAYLIST_UNSUPPORTED_MESSAGE =
  "Discord direct audio URLs must point to an audio file, not a playlist.";

const STATIC_AUDIO_COMMAND_VALIDATION_OPTIONS = {
  resolveHostname: false,
} as const;

export async function resolveStaticAudioItem(normalizedUrl: string): Promise<{
  metadata: {
    platform: "static-audio";
    url: string;
  };
  streamUrl: string;
}> {
  if (isPlaylistUrl(normalizedUrl)) {
    throw new Error(STATIC_AUDIO_PLAYLIST_UNSUPPORTED_MESSAGE);
  }

  const validation = await validatePublicStaticAudioUrl(
    normalizedUrl,
    STATIC_AUDIO_COMMAND_VALIDATION_OPTIONS
  );
  if (!validation.ok) {
    throw new Error(STATIC_AUDIO_VALIDATION_MESSAGES[validation.reason]);
  }

  return {
    metadata: {
      platform: "static-audio" as const,
      url: validation.url,
    },
    streamUrl: validation.url,
  };
}

function pickAudioUrl(delivery: MediaDelivery): string | undefined {
  const progressive = delivery.audio?.find(
    (format) => format.protocol === "progressive"
  );
  return progressive?.url ?? delivery.primary?.url ?? delivery.audio?.[0]?.url;
}

function resolveMediaDelivery(source: string, url: string) {
  switch (source) {
    case "bandcamp": {
      return Bandcamp.Bandcamp.use((bandcamp) => bandcamp.getMedia(url));
    }
    case "soundcloud": {
      return SoundCloud.SoundCloud.use((soundcloud) =>
        soundcloud.getMedia(url, { protocols: ["progressive", "hls"] })
      );
    }
    case "mixcloud": {
      return Mixcloud.Mixcloud.use((mixcloud) =>
        mixcloud.getMedia(url, { protocols: ["progressive", "hls"] })
      );
    }
    case "youtube": {
      return YouTube.YouTube.use((youtube) => youtube.getMedia(url));
    }
    case "radio-garden": {
      return RadioGarden.RadioGarden.use((radioGarden) =>
        radioGarden.getMedia(url)
      );
    }
    case "radio": {
      return Radio.Radio.use((radio) => radio.getMedia(url));
    }
    default: {
      return Effect.fail(undefined);
    }
  }
}

function formatSourceError(error: SourceError): string {
  switch (error._tag) {
    case "InvalidInput": {
      return "Unsupported URL. Supported: Bandcamp, SoundCloud, Mixcloud, YouTube, Radio Garden, Radio, or direct audio file URLs.";
    }
    case "NotFound": {
      return error.message;
    }
    case "RateLimited": {
      return `Rate limited by source: ${error.message}`;
    }
    case "Blocked": {
      return `Source blocked (${error.reason}): ${error.message}`;
    }
    case "PlaybackUnavailable": {
      return error.message;
    }
    default: {
      return error.message;
    }
  }
}

function mediaToQueueTrack(
  media: Media,
  streamUrl: string,
  requestedBy: string
): QueueTrack {
  return {
    artist: media.creator?.name ?? media.subtitle ?? "",
    duration: media.durationSec,
    isLiveStream:
      media.live === true ||
      media.kind === "station" ||
      media.source === "radio-garden" ||
      media.source === "radio",
    platform: media.source === "radio-garden" ? "radiogarden" : media.source,
    requestedBy,
    streamUrl,
    thumbnail: media.images?.[0]?.url,
    title: media.title,
    url: media.url,
  };
}

const resolveMediaTrack = Effect.fn("DiscordBot.resolveMediaTrack")(function* (
  media: Media,
  requestedBy: string
) {
  if (media.audioUrl) {
    return mediaToQueueTrack(media, media.audioUrl, requestedBy);
  }
  const delivery = yield* resolveMediaDelivery(media.source, media.url);
  const streamUrl = pickAudioUrl(delivery);
  if (!streamUrl) {
    return;
  }
  return mediaToQueueTrack(media, streamUrl, requestedBy);
});

const resolveCollectionTracks = Effect.fn("DiscordBot.resolveCollectionTracks")(
  function* (collection: Collection, requestedBy: string) {
    const mediaItems = (collection.items ?? []).filter(
      (item): item is Media => item.type === "media"
    );

    if (collection.source === "youtube") {
      const tracks: QueueTrack[] = [];
      for (const item of mediaItems) {
        const ref = parseYouTubeUrl(item.url);
        if (ref?.kind === "video") {
          tracks.push(
            mediaToQueueTrack(item, `yt:${ref.videoId}`, requestedBy)
          );
        }
      }
      return tracks;
    }

    const resolved = yield* Effect.forEach(
      mediaItems,
      (item) =>
        resolveMediaTrack(item, requestedBy).pipe(
          Effect.orElseSucceed(() => undefined)
        ),
      { concurrency: 4 }
    );
    return resolved.filter((track): track is QueueTrack => track !== undefined);
  }
);

const resolveSourceItemToTracks = Effect.fn("DiscordBot.resolveSourceItem")(
  function* (item: SourceItem, requestedBy: string) {
    if (item.type === "media") {
      const track = yield* resolveMediaTrack(item, requestedBy);
      return track ? [track] : [];
    }
    return yield* resolveCollectionTracks(item, requestedBy);
  }
);

export async function resolveTrack(
  url: string,
  requestedBy: string
): Promise<QueueTrack | QueueTrack[]> {
  const trimmed = url.trim();
  const matchedSource = RESOLVABLE_SOURCES.some(
    (source) => source.parseUrl(trimmed) !== undefined
  );

  if (!matchedSource) {
    if (isStaticAudioUrl(trimmed)) {
      const staticItem = await resolveStaticAudioItem(trimmed);
      return {
        artist: "",
        isLiveStream: false,
        platform: "static-audio",
        requestedBy,
        streamUrl: staticItem.streamUrl,
        title: getFilenameFromUrl(staticItem.streamUrl),
        url: staticItem.metadata.url,
      };
    }
    throw new Error(
      "Unsupported URL. Supported: Bandcamp, SoundCloud, Mixcloud, YouTube, Radio Garden, Radio, or direct audio file URLs."
    );
  }

  const result = await runtime.runPromise(
    Effect.gen(function* () {
      const sources = yield* Effect.all([
        Bandcamp.Bandcamp,
        SoundCloud.SoundCloud,
        Mixcloud.Mixcloud,
        YouTube.YouTube,
        RadioGarden.RadioGarden,
        Radio.Radio,
      ]);
      const item = yield* resolveAny(trimmed, sources);
      return yield* resolveSourceItemToTracks(item, requestedBy);
    }).pipe(Effect.result)
  );
  if (Result.isFailure(result)) {
    throw new Error(
      result.failure
        ? formatSourceError(result.failure)
        : "No playable streams found for this URL."
    );
  }
  const tracks = result.success;
  if (tracks.length === 0) {
    throw new Error("No playable streams found for this URL.");
  }
  if (tracks.length === 1) {
    return tracks[0] ?? [];
  }
  return tracks;
}

export async function resolveYouTubeStreamUrl(
  videoId: string
): Promise<string | null> {
  const result = await runtime.runPromise(
    YouTube.YouTube.use((youtube) => youtube.getMedia(videoId)).pipe(
      Effect.map((delivery) => pickAudioUrl(delivery) ?? null),
      Effect.result
    )
  );
  if (Result.isFailure(result)) {
    throw new Error(formatSourceError(result.failure), {
      cause: result.failure,
    });
  }
  return result.success;
}
