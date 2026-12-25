import { AppError } from "@avoid.quest/error";
import type { AppErrorInit } from "@avoid.quest/error";
import { httpStatus, isSourceError } from "@avoid.quest/sources";

export type ServerPlatform =
  | "bandcamp"
  | "mixcloud"
  | "radio-shows"
  | "radiogarden"
  | "soundcloud"
  | "spotify";

const PLATFORMS = {
  bandcamp: ["Bandcamp", "BANDCAMP_ITEM_LOAD_FAILED"],
  mixcloud: ["Mixcloud", "MIXCLOUD_ITEM_LOAD_FAILED"],
  "radio-shows": ["The station", "RADIO_SHOW_LOAD_FAILED"],
  radiogarden: ["Radio Garden", "RADIO_GARDEN_ITEM_LOAD_FAILED"],
  soundcloud: ["SoundCloud", "SOUNDCLOUD_ITEM_LOAD_FAILED"],
  spotify: ["Spotify", "SPOTIFY_METADATA_LOAD_FAILED"],
} as const satisfies Record<ServerPlatform, readonly [string, string]>;

export function providerError(
  platform: ServerPlatform,
  message: string,
  options: {
    category?: AppErrorInit["category"];
    cause?: unknown;
    expected?: boolean;
    status?: number;
  } = {}
): AppError {
  return new AppError({
    category: options.category ?? "dependency",
    cause: options.cause,
    code: PLATFORMS[platform][1],
    expected: options.expected ?? false,
    safeMessage: message,
    status: options.status ?? 500,
  });
}

/** A platform's failure in the listener's words. The failure itself goes along as the cause. */
export function toPlatformError(
  platform: ServerPlatform,
  cause: unknown
): AppError {
  if (cause instanceof AppError) {
    return cause;
  }
  const [name] = PLATFORMS[platform];
  const noAnswer = `${name} doesn't answer right now. Try again in a bit.`;
  if (!isSourceError(cause)) {
    return providerError(platform, noAnswer, { cause });
  }
  const status = httpStatus(cause);
  switch (cause._tag) {
    case "InvalidInput": {
      return providerError(platform, "Radio can't play that link.", {
        category: "validation",
        cause,
        expected: true,
        status,
      });
    }
    case "NotFound": {
      return providerError(platform, "There's nothing at that link.", {
        category: "validation",
        cause,
        expected: true,
        status,
      });
    }
    case "PlaybackUnavailable": {
      return providerError(platform, `${name} doesn't give this one out.`, {
        cause,
        status,
      });
    }
    case "Blocked": {
      return providerError(platform, noAnswer, {
        category: cause.reason === "ssrf" ? "security" : "dependency",
        cause,
        status,
      });
    }
    default: {
      // A platform that has enough of Radio's server ("RateLimited") says nothing of this listener.
      return providerError(platform, noAnswer, {
        // A track that plays asks again for as long as its platform can't be reached.
        category: cause._tag === "NetworkError" ? "network" : "dependency",
        cause,
        status,
      });
    }
  }
}
