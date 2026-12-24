import { NetworkError } from "@avoid.quest/sources";
import type {
  LiveStatus,
  SourceError,
  SourceServices,
} from "@avoid.quest/sources";
import { getCuratedStation, Radio } from "@avoid.quest/sources/radio";
import type { RadioLiveStatusOptions } from "@avoid.quest/sources/radio";
import { Effect, Result } from "effect";

import type { RadioMetadataConfig } from "./types";

export type NowPlayingConfig = Exclude<RadioMetadataConfig, { kind: "none" }>;

const TIMEOUT = "24 seconds";

type Read = {
  options?: RadioLiveStatusOptions;
  station: string;
};

/** What a saved configuration asks of kit, in order. Kit knows its own stations' services by id. */
function readsFor(streamUrl: string, config: NowPlayingConfig): Read[] {
  const icy: Read = { options: { protocol: "icy" }, station: streamUrl };
  switch (config.kind) {
    case "nts-live-api": {
      return [{ station: config.channel === "2" ? "nts-2" : "nts-1" }];
    }
    case "lyl-api": {
      return [{ station: "lyl" }];
    }
    case "hkcr-schedule": {
      return [{ station: "hkcr" }];
    }
    case "radio-alhara-api": {
      return [{ station: "alhara" }];
    }
    case "radio-blackout-api": {
      return [{ station: "blackout" }];
    }
    case "resonance-extra-api": {
      return [{ station: "resonance-extra" }];
    }
    case "airtime-live-info": {
      const curated = getCuratedStation(streamUrl);
      const isCurated =
        curated?.metadataKind === config.kind &&
        config.urls.every((url) => curated.metadataUrls?.includes(url));
      return isCurated
        ? [{ station: curated.id }]
        : [
            ...config.urls.map((endpoint) => ({
              options: { endpoint, protocol: config.kind },
              station: streamUrl,
            })),
            icy,
          ];
    }
    case "azuracast-now-playing":
    case "shoutcast-status":
    case "icecast-status": {
      return [
        {
          options: {
            protocol: config.kind,
            ...(config.url ? { endpoint: config.url } : {}),
            ...("sid" in config && config.sid ? { sid: config.sid } : {}),
          },
          station: streamUrl,
        },
        icy,
      ];
    }
    case "icy": {
      return [icy];
    }
    default: {
      const unknown: never = config;
      return unknown;
    }
  }
}

/** What a saved station plays now, from the first of its sources that says. */
export const readNowPlaying = Effect.fnUntraced(
  function* (
    streamUrl: string,
    config: NowPlayingConfig
  ): Effect.fn.Return<LiveStatus | null, SourceError, SourceServices> {
    let failure: SourceError | undefined;
    for (const { options, station } of readsFor(streamUrl, config)) {
      const answer = yield* Effect.result(
        Radio.getLiveStatus(station, options)
      );
      if (Result.isSuccess(answer)) {
        if (answer.success) {
          return answer.success;
        }
        continue;
      }
      failure ??= answer.failure;
      if (
        answer.failure._tag === "Blocked" &&
        answer.failure.reason === "ssrf"
      ) {
        return yield* answer.failure;
      }
    }
    return failure ? yield* failure : null;
  },
  Effect.timeoutOrElse({
    duration: TIMEOUT,
    orElse: () => Effect.fail(new NetworkError({ message: "timed out" })),
  })
);
