import { AppError } from "@avoid.quest/error";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { isSpotifyShortLink } from "@avoid.quest/sources/spotify";
import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import { resolveClientStaticAudio } from "@/lib/audio/client-static-audio-resolver";
import { inferStreamFormat } from "@/lib/audio/playback/stream-format";
import { resolvePlatformItem, resolveSpotifyItem } from "@/lib/platform-client";
import type { PlatformItem } from "@/lib/platform-client";
import { PLATFORM_ITEM_IS_LIST } from "@/lib/platform-types";
import {
  detectPlayablePlatformFromUrl,
  isListLink,
  isPagePlatform,
  isPlayableSpotifyRef,
  MIXCLOUD_UNSUPPORTED_LINK_MESSAGE,
  SPOTIFY_UNSUPPORTED_LINK_MESSAGE,
} from "@/lib/platform-url-policy";
import { resolvePlatformStation } from "@/lib/stations/external-station-workflow";
import { readWholeList } from "@/lib/whole-list";
import { getYouTubeClient } from "@/lib/youtube";
import type { YouTubeClient } from "@/lib/youtube";

type PlatformItemPayloadResult =
  | { data: PlatformItem; ok: true }
  | { error: { code: string; message: string; cause?: unknown }; ok: false };

type PlatformItemLoadOptions = {
  /** Stops what it asks, which can be many YouTube requests. */
  signal?: AbortSignal;
};

type PlatformItemLoaderDependencies = {
  getYouTubeClient: () => Pick<YouTubeClient, "resolveItem">;
  readWholeList?: typeof readWholeList;
  resolvePlatformItem: (
    url: string,
    signal?: AbortSignal
  ) => Promise<PlatformItem>;
  /** Spotify metadata from the server, matched to YouTube in the browser. */
  resolveSpotifyItem: (
    url: string,
    options?: PlatformItemLoadOptions
  ) => Promise<PlatformItem>;
  resolveStaticAudio: (url: string) => Promise<PlatformItem>;
};

export type LoadPlatformItemResult =
  | { radio: Radio; success: true }
  | { code: string; error: string; cause?: unknown; success: false };

async function resolveStaticAudioItem(
  url: string,
  resolver: PlatformItemLoaderDependencies["resolveStaticAudio"]
): Promise<PlatformItemPayloadResult> {
  try {
    return { data: await resolver(url), ok: true };
  } catch (error) {
    return {
      error: {
        cause: error,
        code: "STATIC_AUDIO_CLIENT_RESOLUTION_FAILED",
        message:
          error instanceof Error
            ? error.message
            : "Failed to resolve static audio in the browser",
      },
      ok: false,
    };
  }
}

async function resolveYouTube(
  url: string,
  getClient: PlatformItemLoaderDependencies["getYouTubeClient"],
  readList: (url: string, signal?: AbortSignal) => Promise<PlatformItem>,
  signal?: AbortSignal
): Promise<PlatformItemPayloadResult> {
  try {
    const result = isListLink(url)
      ? await readList(url, signal)
      : await getClient().resolveItem(url, signal);
    return {
      data: { metadata: result.metadata, streamUrl: result.streamUrl },
      ok: true,
    };
  } catch (error) {
    return {
      error: {
        cause: error,
        code: "YOUTUBE_CLIENT_RESOLUTION_FAILED",
        // It may be gone, or YouTube may be: the servers that are asked say the same of both.
        message: "YouTube doesn't give it out right now.",
      },
      ok: false,
    };
  }
}

async function resolveExternalPlatform(
  url: string,
  resolver: (url: string) => Promise<PlatformItem>
): Promise<PlatformItemPayloadResult> {
  try {
    const result = await resolver(url);
    const selectedTrack =
      "tracks" in result.metadata && result.metadata.tracks
        ? result.metadata.tracks.find(
            (track) => track.streamUrl === result.streamUrl
          )
        : undefined;
    const selectedTrackFormat =
      selectedTrack && "format" in selectedTrack
        ? selectedTrack.format
        : undefined;
    return {
      data: {
        format:
          result.format ??
          selectedTrackFormat ??
          inferStreamFormat(result.streamUrl),
        metadata: result.metadata,
        streamUrl: result.streamUrl,
      },
      ok: true,
    };
  } catch (error) {
    return {
      error: {
        cause: error,
        code: "PLATFORM_CLIENT_RESOLUTION_FAILED",
        // The server's words are for the listener, a browser's aren't.
        message:
          error instanceof AppError
            ? error.message
            : "Couldn't load it. Try again in a bit.",
      },
      ok: false,
    };
  }
}

function unsupportedPlatform(
  message = "Unsupported platform URL"
): PlatformItemPayloadResult {
  return {
    error: {
      cause: new AppError({
        category: "validation",
        code: "PLATFORM_UNSUPPORTED_URL",
        safeMessage: message,
      }),
      code: "PLATFORM_UNSUPPORTED_URL",
      message,
    },
    ok: false,
  };
}

/**
 * Why a Spotify or Mixcloud page the radio doesn't play (an artist, a
 * chart) can't load, said before asking the server; null for the rest.
 * A share link is only known once the server follows it.
 */
function unplayablePageMessage(platform: string | null, url: string) {
  if (
    platform === "spotify" &&
    !(isPlayableSpotifyRef(url) || isSpotifyShortLink(url))
  ) {
    return SPOTIFY_UNSUPPORTED_LINK_MESSAGE;
  }
  return platform === "mixcloud" && !Mixcloud.parseUrl(url)
    ? MIXCLOUD_UNSUPPORTED_LINK_MESSAGE
    : null;
}

export function createPlatformItemLoader({
  getYouTubeClient: getClient,
  readWholeList: readAll = readWholeList,
  resolvePlatformItem: resolveExternalItem,
  resolveSpotifyItem: resolveSpotify,
  resolveStaticAudio,
}: PlatformItemLoaderDependencies): (
  url: string,
  options?: PlatformItemLoadOptions
) => Promise<LoadPlatformItemResult> {
  const readList = async (url: string, signal?: AbortSignal) => {
    const { isPartial, ...item } = await readAll(url, signal);
    if (isPartial) {
      toast.warning("Some of it couldn't be read, so it's not all here.");
    }
    return item;
  };
  const resolveItem = async (url: string, signal?: AbortSignal) => {
    if (isListLink(url)) {
      return await readList(url, signal);
    }
    try {
      return await resolveExternalItem(url, signal);
    } catch (error) {
      // Only the server sees where a short link leads.
      if (error instanceof AppError && error.code === PLATFORM_ITEM_IS_LIST) {
        return await readList(url, signal);
      }
      throw error;
    }
  };
  return async (url, options) => {
    const signal = options?.signal;
    const result = await resolvePlatformStation(url, async (normalizedUrl) => {
      const platform = detectPlayablePlatformFromUrl(normalizedUrl);
      const unplayable = unplayablePageMessage(platform, normalizedUrl);
      if (unplayable) {
        return unsupportedPlatform(unplayable);
      }
      if (platform === "static-audio") {
        return await resolveStaticAudioItem(normalizedUrl, resolveStaticAudio);
      }
      if (platform === "youtube") {
        return await resolveYouTube(normalizedUrl, getClient, readList, signal);
      }
      if (platform === "radiogarden" || isPagePlatform(platform)) {
        return await resolveExternalPlatform(normalizedUrl, (itemUrl) =>
          resolveItem(itemUrl, signal)
        );
      }
      if (platform === "spotify") {
        return await resolveExternalPlatform(normalizedUrl, (spotifyUrl) =>
          resolveSpotify(spotifyUrl, { signal })
        );
      }
      return unsupportedPlatform();
    });
    if (!result.ok) {
      return {
        cause: result.error.cause,
        code: result.error.code,
        error: result.error.message,
        success: false,
      };
    }
    return { radio: result.data, success: true };
  };
}

export const loadPlatformItem = createPlatformItemLoader({
  getYouTubeClient,
  resolvePlatformItem,
  resolveSpotifyItem: (url, options) =>
    resolveSpotifyItem(url, {
      signal: options?.signal,
      youtube: getYouTubeClient(),
    }),
  resolveStaticAudio: async (url) => {
    const resolved = await resolveClientStaticAudio(url);
    return {
      format: resolved.format,
      metadata: resolved.metadata,
      streamUrl: resolved.streamUrl,
    };
  },
});
