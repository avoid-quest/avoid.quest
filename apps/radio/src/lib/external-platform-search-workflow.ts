import type {
  BandcampSearchFilter,
  BandcampSearchResult,
  ExternalPlatformSearchParams,
  MixcloudSearchResult,
  RadioGardenSearchResult,
  SearchablePlatform,
  SoundCloudSearchResult,
  UnifiedSearchResult,
  YouTubeSearchFilter,
  YouTubeSearchResult,
} from "@/lib/platform-types";

export type ExternalPlatformSearchAdapters = {
  bandcamp: {
    search: (
      query: string,
      filter: BandcampSearchFilter,
      signal?: AbortSignal
    ) => Promise<BandcampSearchResult[]>;
  };
  mixcloud?: {
    search: (
      query: string,
      signal?: AbortSignal
    ) => Promise<MixcloudSearchResult[]>;
  };
  "radio-shows"?: {
    search: (
      query: string,
      signal?: AbortSignal
    ) => Promise<UnifiedSearchResult[]>;
  };
  radiogarden: {
    search: (
      query: string,
      signal?: AbortSignal
    ) => Promise<RadioGardenSearchResult[]>;
  };
  soundcloud: {
    search: (
      query: string,
      signal?: AbortSignal
    ) => Promise<SoundCloudSearchResult[]>;
  };
  youtube: {
    search: (
      query: string,
      filter: YouTubeSearchFilter,
      signal?: AbortSignal
    ) => Promise<YouTubeSearchResult[]>;
  };
};

type CreateExternalPlatformSearchWorkflowOptions = {
  adapters: ExternalPlatformSearchAdapters;
  reportProviderError?: (provider: SearchablePlatform, error: unknown) => void;
};

function transformBandcampResults(
  results: readonly BandcampSearchResult[]
): UnifiedSearchResult[] {
  return results.map((item) => ({
    ...(item.albumTitle ? { albumTitle: item.albumTitle } : {}),
    artist: item.artist,
    id: `bc-${item.id}`,
    ...(item.type === "track" ? {} : { isList: true as const }),
    platform: "bandcamp",
    ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
    title: item.title,
    type: item.type,
    url: item.url,
  }));
}

function transformMixcloudResults(
  results: readonly MixcloudSearchResult[]
): UnifiedSearchResult[] {
  return results.map((item) => ({
    artist: item.artist,
    ...(item.duration === undefined ? {} : { duration: item.duration }),
    id: `mc-${item.id}`,
    platform: "mixcloud",
    ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
    title: item.title,
    type: "show",
    url: item.url,
  }));
}

function transformRadioGardenResults(
  results: readonly RadioGardenSearchResult[]
): UnifiedSearchResult[] {
  return results.map((item) => ({
    artist:
      [item.placeTitle, item.countryTitle].filter(Boolean).join(", ") ||
      item.subtitle,
    id: `rg-${item.channelId}`,
    platform: "radiogarden",
    title: item.title,
    type: "station",
    url: item.url,
  }));
}

function transformSoundCloudResults(
  results: readonly SoundCloudSearchResult[]
): UnifiedSearchResult[] {
  return results.map((item) => ({
    artist: item.artist,
    duration: item.duration,
    id: `sc-${item.id}`,
    platform: "soundcloud",
    ...(item.streamable === false ? { streamable: false } : {}),
    ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
    title: item.title,
    type: "track",
    url: item.url,
  }));
}

function transformYouTubeResults(
  results: readonly YouTubeSearchResult[]
): UnifiedSearchResult[] {
  return results.map((item) => ({
    artist: item.author,
    ...(item.duration === undefined ? {} : { duration: item.duration }),
    id: `yt-${item.videoId}`,
    platform: "youtube",
    ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
    title: item.title,
    type: "video",
    url: `https://youtube.com/watch?v=${item.videoId}`,
  }));
}

const MAX_INTERLEAVE_ROUNDS = 8;

function interleaveGroups(
  groups: readonly (readonly UnifiedSearchResult[])[]
): UnifiedSearchResult[] {
  const combined: UnifiedSearchResult[] = [];
  for (let index = 0; index < MAX_INTERLEAVE_ROUNDS; index += 1) {
    for (const group of groups) {
      const entry = group[index];
      if (entry) {
        combined.push(entry);
      }
    }
  }
  for (const group of groups) {
    if (group.length > MAX_INTERLEAVE_ROUNDS) {
      combined.push(...group.slice(MAX_INTERLEAVE_ROUNDS));
    }
  }
  return combined;
}

export function createExternalPlatformSearchWorkflow({
  adapters,
  reportProviderError,
}: CreateExternalPlatformSearchWorkflowOptions) {
  async function searchSingle(
    platform: SearchablePlatform,
    query: string,
    bandcampFilter: BandcampSearchFilter,
    youtubeFilter: YouTubeSearchFilter,
    signal?: AbortSignal
  ): Promise<UnifiedSearchResult[]> {
    switch (platform) {
      case "bandcamp": {
        return transformBandcampResults(
          await adapters.bandcamp.search(query, bandcampFilter, signal)
        );
      }
      case "mixcloud": {
        if (!adapters.mixcloud) {
          throw new Error("Mixcloud search adapter is not configured");
        }
        return transformMixcloudResults(
          await adapters.mixcloud.search(query, signal)
        );
      }
      case "radio-shows": {
        return (await adapters["radio-shows"]?.search(query, signal)) ?? [];
      }
      case "radiogarden": {
        return transformRadioGardenResults(
          await adapters.radiogarden.search(query, signal)
        );
      }
      case "soundcloud": {
        return transformSoundCloudResults(
          await adapters.soundcloud.search(query, signal)
        );
      }
      case "youtube": {
        return transformYouTubeResults(
          await adapters.youtube.search(query, youtubeFilter, signal)
        );
      }
      default: {
        throw new Error(`Unsupported platform: ${String(platform)}`);
      }
    }
  }

  return {
    search: async (
      params: ExternalPlatformSearchParams,
      signal?: AbortSignal
    ): Promise<UnifiedSearchResult[]> => {
      if (signal?.aborted) {
        throw signal.reason;
      }
      const query = params.query.trim();
      if (!query) {
        return [];
      }

      if (params.platform !== "all") {
        try {
          return await searchSingle(
            params.platform,
            query,
            params.bandcampFilter ?? "",
            params.youtubeFilter ?? "songs",
            signal
          );
        } catch (error) {
          if (signal?.aborted) {
            throw signal.reason;
          }
          reportProviderError?.(params.platform, error);
          throw error;
        }
      }

      const providers: SearchablePlatform[] = [
        "bandcamp",
        ...(adapters.mixcloud ? (["mixcloud"] as const) : []),
        "radiogarden",
        "soundcloud",
        "youtube",
      ];

      const groups = await Promise.all(
        providers.map(async (provider) => {
          try {
            return await searchSingle(provider, query, "t", "songs", signal);
          } catch (error) {
            if (signal?.aborted) {
              throw signal.reason;
            }
            reportProviderError?.(provider, error);
            return [];
          }
        })
      );
      signal?.throwIfAborted();

      return interleaveGroups(groups);
    },
  };
}
