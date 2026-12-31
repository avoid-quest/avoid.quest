import { abortReason } from "@/lib/abort";
import type { Radio } from "@/lib/audio";
import type {
  ExternalPlatformSearchParams,
  SearchPlatform,
  UnifiedSearchResult,
} from "@/lib/platform-types";
import type {
  StationDiscovery,
  StationDiscoveryResult,
  StationDiscoverySource,
} from "@/lib/stations/station-discovery";

export type SourceSearchPlatform = SearchPlatform | "radio-browser" | "local";
export type SourceSearchResult = Omit<UnifiedSearchResult, "platform"> & {
  platform: UnifiedSearchResult["platform"] | "local" | "radio-browser";
  /** It isn't known yet what will stand here. */
  isPending?: true;
  /** Directory results have already passed station intake and audio probing. */
  radio?: Radio;
};
export type SourceSearchParams = Omit<
  ExternalPlatformSearchParams,
  "platform"
> & {
  platform: SourceSearchPlatform;
  knownStations?: readonly Radio[];
  onProgress?: (results: SourceSearchResult[]) => void;
  onDirectoryFailure?: (
    sources: Exclude<StationDiscoverySource, "local">[]
  ) => void;
  playbackNeedsNetwork?: boolean;
};
const TRACK_PROVIDERS = [
  "radio-shows",
  "bandcamp",
  "mixcloud",
  "soundcloud",
  "youtube",
] as const;

/**
 * The first row of a search over all sources: what somebody typed may be the
 * name of a show. Stations answer last, and rows that show keep their places,
 * so this one stands there, empty, until they have.
 */
const LEADING_SHOW: SourceSearchResult = {
  artist: "",
  id: "leading-show",
  isPending: true,
  platform: "radio-shows",
  title: "",
  type: "show",
  url: "",
};

function stationResult(result: StationDiscoveryResult): SourceSearchResult {
  return {
    artist: [result.location, result.country].filter(Boolean).join(", "),
    id: result.key,
    platform:
      result.action.type === "radio-garden"
        ? "radiogarden"
        : result.action.type,
    radio: result.action.radio,
    thumbnail: result.logoUrl,
    title: result.name,
    type: "station",
    url: result.action.radio.streamUrl,
  };
}

/** One search session owns platform fan-out and the existing verified station discovery. */
export function createSourceSearchWorkflow({
  searchPlatform,
  createDiscovery,
}: {
  searchPlatform: (
    params: ExternalPlatformSearchParams,
    signal?: AbortSignal
  ) => Promise<UnifiedSearchResult[]>;
  createDiscovery: (platform: SourceSearchPlatform) => StationDiscovery;
}) {
  return {
    async search(
      params: SourceSearchParams,
      signal: AbortSignal
    ): Promise<SourceSearchResult[]> {
      signal.throwIfAborted();
      const groups = new Map<string, SourceSearchResult[]>();
      let areShowsPending = params.platform === "all";
      const snapshot = (): SourceSearchResult[] => {
        const lists = [...groups.values()];
        const results = Array.from(
          { length: Math.max(0, ...lists.map((list) => list.length)) },
          (_, index) =>
            lists.flatMap((list) => (list[index] ? [list[index]] : []))
        ).flat();
        if (params.platform !== "all") {
          return results;
        }
        const [first, ...rest] = results;
        if (areShowsPending && first) {
          return [LEADING_SHOW, ...results];
        }
        return first?.platform === "radio-shows"
          ? [{ ...first, id: LEADING_SHOW.id }, ...rest]
          : results;
      };
      const publish = (provider: string, results: SourceSearchResult[]) => {
        if (signal.aborted) {
          return;
        }
        groups.set(provider, results);
        if (provider === "radio-shows") {
          areShowsPending = false;
        }
        params.onProgress?.(snapshot());
      };
      const providers =
        params.platform === "all"
          ? TRACK_PROVIDERS
          : TRACK_PROVIDERS.filter((provider) => provider === params.platform);
      let failures = 0;
      let directoryFailed = false;
      const pending = providers.map(async (platform) => {
        groups.set(platform, []);
        try {
          publish(
            platform,
            await searchPlatform(
              {
                ...params,
                bandcampFilter: params.bandcampFilter ?? "t",
                platform,
              },
              signal
            )
          );
        } catch (error) {
          if (signal.aborted) {
            return;
          }
          failures += 1;
          if (params.platform !== "all") {
            throw error;
          }
          if (platform === "radio-shows") {
            publish(platform, []);
          }
        }
      });
      if (
        ["all", "local", "radiogarden", "radio-browser"].includes(
          params.platform
        )
      ) {
        groups.set("stations", []);
        pending.push(
          // oxlint-disable-next-line promise/avoid-new -- the directories tell what they find by calls, more than once
          new Promise<void>((resolve, reject) => {
            const discovery = createDiscovery(params.platform);
            let cancel: () => void = () => undefined;
            const abort = () => {
              cancel();
              reject(abortReason(signal));
            };
            signal.addEventListener("abort", abort, { once: true });
            cancel = discovery.search(
              {
                knownStations:
                  params.platform === "all" || params.platform === "local"
                    ? (params.knownStations ?? [])
                    : [],
                playbackNeedsNetwork: params.playbackNeedsNetwork,
                query: params.query,
              },
              (state) => {
                if (signal.aborted) {
                  return;
                }
                if (state.failedSources?.length) {
                  directoryFailed = true;
                  params.onDirectoryFailure?.(state.failedSources);
                }
                publish("stations", state.results.map(stationResult));
                if (!state.isSearching) {
                  signal.removeEventListener("abort", abort);
                  resolve();
                }
              }
            );
          })
        );
      }
      await Promise.all(pending);
      signal.throwIfAborted();
      if (directoryFailed && snapshot().length === 0) {
        throw new Error("Couldn’t reach the station directory. Try again.");
      }
      if (failures === TRACK_PROVIDERS.length && snapshot().length === 0) {
        throw new Error("Search is unavailable. Try again or paste a link.");
      }
      return snapshot();
    },
  };
}
