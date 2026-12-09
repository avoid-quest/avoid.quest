import {
  type Collection,
  type Media,
  type MediaDelivery,
  resolveAny,
  runSourceEffect,
  type SourceError,
  type SourceItem,
} from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { createNodePinnedFetch } from "@avoid.quest/sources/node";
import { Radio } from "@avoid.quest/sources/radio";
import { RadioGarden } from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import {
  parseYouTubeUrl,
  YouTube,
  type YouTubeInstance,
} from "@avoid.quest/sources/youtube";
import {
  getFilenameFromUrl,
  isPlaylistUrl,
  isStaticAudioUrl,
  type PublicStaticAudioUrlFailure,
  validatePublicStaticAudioUrl,
} from "@avoid.quest/url-policy/static-audio";
import { Effect } from "effect";

import { config } from "../config.js";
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

export function getBotYouTubeServers(): readonly YouTubeInstance[] {
  return [{ kind: "invidious", url: config.invidiousInstanceUrl() }];
}

let cachedBotFetch: typeof globalThis.fetch | undefined;

function getRequestUrl(input: string | URL | Request): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
}

export function getBotSourceFetch(): typeof globalThis.fetch {
  if (cachedBotFetch) {
    return cachedBotFetch;
  }
  const pinnedFetch = createNodePinnedFetch();
  const invidiousOrigin = URL.parse(config.invidiousInstanceUrl())?.origin;

  const wrapped: typeof globalThis.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => {
      const auth = config.invidiousAuth();
      if (!(auth && invidiousOrigin)) {
        return pinnedFetch(input, init);
      }
      const targetUrl = getRequestUrl(input);
      try {
        if (new URL(targetUrl).origin === invidiousOrigin) {
          const headers = new Headers(
            init?.headers ??
              (input instanceof Request ? input.headers : undefined)
          );
          if (!headers.has("authorization")) {
            headers.set(
              "authorization",
              `Basic ${Buffer.from(auth).toString("base64")}`
            );
          }
          return pinnedFetch(input, { ...init, headers });
        }
      } catch {
        // Fall through to default pinned fetch
      }
      return pinnedFetch(input, init);
    },
    { preconnect: () => undefined }
  );

  cachedBotFetch = wrapped;
  return wrapped;
}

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
    case "bandcamp":
      return Bandcamp.getMedia(url);
    case "soundcloud":
      return SoundCloud.getMedia(url, { protocols: ["progressive", "hls"] });
    case "mixcloud":
      return Mixcloud.getMedia(url, { protocols: ["progressive", "hls"] });
    case "youtube":
      return YouTube.getMedia(url);
    case "radio-garden":
      return RadioGarden.getMedia(url);
    case "radio":
      return Radio.getMedia(url);
    default:
      return Effect.fail(undefined);
  }
}

function formatSourceError(error: SourceError): string {
  switch (error._tag) {
    case "InvalidInput":
      return "Unsupported URL. Supported: Bandcamp, SoundCloud, Mixcloud, YouTube, Radio Garden, Radio, or direct audio file URLs.";
    case "NotFound":
      return error.message;
    case "RateLimited":
      return `Rate limited by source: ${error.message}`;
    case "Blocked":
      return `Source blocked (${error.reason}): ${error.message}`;
    case "PlaybackUnavailable":
      return error.message;
    default:
      return error.message;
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
          Effect.catch(() => Effect.succeed(undefined))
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

  const program = Effect.gen(function* () {
    const item = yield* resolveAny(trimmed, RESOLVABLE_SOURCES);
    return yield* resolveSourceItemToTracks(item, requestedBy);
  }).pipe(
    Effect.provideService(YouTube.Servers, getBotYouTubeServers()),
    Effect.catchTags({
      Blocked: (e) => Effect.fail(new Error(formatSourceError(e))),
      InvalidInput: (e) => Effect.fail(new Error(formatSourceError(e))),
      NetworkError: (e) => Effect.fail(new Error(formatSourceError(e))),
      NotFound: (e) => Effect.fail(new Error(formatSourceError(e))),
      PlaybackUnavailable: (e) => Effect.fail(new Error(formatSourceError(e))),
      RateLimited: (e) => Effect.fail(new Error(formatSourceError(e))),
      SchemaDrift: (e) => Effect.fail(new Error(formatSourceError(e))),
      Upstream: (e) => Effect.fail(new Error(formatSourceError(e))),
    })
  );

  const tracks = await runSourceEffect(program, { fetch: getBotSourceFetch() });
  if (tracks.length === 0) {
    throw new Error("No playable streams found for this URL.");
  }
  if (tracks.length === 1) {
    return tracks[0] ?? [];
  }
  return tracks;
}

export function resolveYouTubeStreamUrl(
  videoId: string
): Promise<string | null> {
  const program = YouTube.getMedia(videoId).pipe(
    Effect.provideService(YouTube.Servers, getBotYouTubeServers()),
    Effect.map((delivery) => pickAudioUrl(delivery) ?? null),
    Effect.catchTags({
      Blocked: (e) =>
        Effect.fail(new Error(formatSourceError(e), { cause: e })),
      InvalidInput: (e) =>
        Effect.fail(new Error(formatSourceError(e), { cause: e })),
      NetworkError: (e) =>
        Effect.fail(new Error(formatSourceError(e), { cause: e })),
      NotFound: (e) =>
        Effect.fail(new Error(formatSourceError(e), { cause: e })),
      PlaybackUnavailable: (e) =>
        Effect.fail(new Error(formatSourceError(e), { cause: e })),
      RateLimited: (e) =>
        Effect.fail(new Error(formatSourceError(e), { cause: e })),
      SchemaDrift: (e) =>
        Effect.fail(new Error(formatSourceError(e), { cause: e })),
      Upstream: (e) =>
        Effect.fail(new Error(formatSourceError(e), { cause: e })),
    })
  );
  return runSourceEffect(program, { fetch: getBotSourceFetch() });
}
