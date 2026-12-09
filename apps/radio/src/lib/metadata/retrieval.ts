import { captureError } from "@avoid.quest/error";
import { runSourceEffect, SourceRequestConfig } from "@avoid.quest/sources";
import type { LiveStatus, SourceError } from "@avoid.quest/sources";
import { getCuratedStation, Radio } from "@avoid.quest/sources/radio";
import type { RadioLiveStatusOptions } from "@avoid.quest/sources/radio";
import { Clock, Effect } from "effect";

import type { StreamUrlValidationFailure } from "@/lib/proxy/url-policy";

import { RADIO_METADATA_SUCCESS_TTL_MS } from "./cache";
import type { MetadataCache } from "./cache";
import type {
  RadioMetadataConfig,
  RadioMetadataErrorCode,
  RadioMetadataResponse,
  RadioNowPlaying,
} from "./types";
import { RadioMetadataValidationError } from "./upstream-fetch";
import type { MetadataUpstreamFetch } from "./upstream-fetch";

export type RadioMetadataRetrievalDependencies = {
  cache?: MetadataCache;
  captureError?: typeof captureError;
  fetchFollowingPublicRedirects: MetadataUpstreamFetch;
  now?: () => number;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 8000;
const ICY_FALLBACK_TTL_MS = 60_000;

function errorResponse(
  code: RadioMetadataErrorCode,
  message: string
): Extract<RadioMetadataResponse, { ok: false }> {
  return { error: { code, message }, ok: false };
}

function unsupportedMetadataResponse(): Extract<
  RadioMetadataResponse,
  { ok: false }
> {
  return errorResponse(
    "RADIO_METADATA_UNSUPPORTED",
    "No standard now-playing metadata was found for this stream"
  );
}

export function validationErrorForReason(
  reason: StreamUrlValidationFailure
): Extract<RadioMetadataResponse, { ok: false }> {
  switch (reason) {
    case "required": {
      return errorResponse(
        "RADIO_METADATA_URL_REQUIRED",
        "URL parameter is required"
      );
    }
    case "internal-address": {
      return errorResponse(
        "RADIO_METADATA_INTERNAL_ADDRESS",
        "Internal addresses are not allowed"
      );
    }
    case "hostname-resolution-failed": {
      return errorResponse(
        "RADIO_METADATA_HOSTNAME_RESOLUTION_FAILED",
        "Failed to resolve stream host"
      );
    }
    case "invalid-url":
    case "invalid-protocol": {
      return errorResponse("RADIO_METADATA_INVALID_URL", "Invalid stream URL");
    }
    default: {
      const exhaustive: never = reason;
      throw new Error(
        `Unsupported stream URL validation reason: ${String(exhaustive)}`
      );
    }
  }
}

export function withWallClock<A, E, R>(
  effect: Effect.Effect<A, E, R>,
  now: () => number
): Effect.Effect<A, E, R> {
  if (now === Date.now) {
    return effect;
  }
  return Clock.clockWith((baseClock) =>
    Effect.provideService(effect, Clock.Clock, {
      currentTimeMillis: Effect.sync(now),
      currentTimeMillisUnsafe: now,
      currentTimeNanos: Effect.sync(
        () => BigInt(Math.trunc(now())) * 1_000_000n
      ),
      currentTimeNanosUnsafe: () => BigInt(Math.trunc(now())) * 1_000_000n,
      monotonicTimeNanos: baseClock.monotonicTimeNanos,
      monotonicTimeNanosUnsafe: () => baseClock.monotonicTimeNanosUnsafe(),
      sleep: (duration) => baseClock.sleep(duration),
    })
  );
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException &&
      (error.name === "AbortError" || error.name === "TimeoutError")) ||
    (error instanceof Error && error.name === "AbortError")
  );
}

const TIMEOUT_ERROR_PATTERN = /timed?\s*out|abort/i;

function isTimeoutSourceError(error: SourceError): boolean {
  return (
    error._tag === "NetworkError" && TIMEOUT_ERROR_PATTERN.test(error.message)
  );
}

type ProviderCallOutcome =
  | { kind: "status"; status: LiveStatus }
  | { kind: "empty" }
  | { kind: "validation-error"; reason: StreamUrlValidationFailure }
  | { kind: "error"; error: SourceError };

function isFailClosedValidationOutcome(outcome: ProviderCallOutcome): boolean {
  return (
    outcome.kind === "validation-error" ||
    (outcome.kind === "error" &&
      outcome.error._tag === "Blocked" &&
      outcome.error.reason === "ssrf")
  );
}

function isValidationErrorCode(code: RadioMetadataErrorCode): boolean {
  return (
    code === "RADIO_METADATA_INTERNAL_ADDRESS" ||
    code === "RADIO_METADATA_HOSTNAME_RESOLUTION_FAILED" ||
    code === "RADIO_METADATA_INVALID_URL" ||
    code === "RADIO_METADATA_URL_REQUIRED"
  );
}

async function runLiveStatusProbe(
  target: string,
  options: RadioLiveStatusOptions,
  context: {
    fetchFollowingPublicRedirects: MetadataUpstreamFetch;
    now: () => number;
    signal: AbortSignal;
    timeoutMs: number;
  }
): Promise<ProviderCallOutcome> {
  let validationFailure: StreamUrlValidationFailure | undefined;
  // Curated brand lookups pass the unwrapped isolate fetch so kit shares its
  // per-fetch response cache across requests. Explicit protocol probes are
  // never cached by kit, so wrapping them preserves redirect/DNS rejections.
  const probeFetch: MetadataUpstreamFetch = options.protocol
    ? async (input, init) => {
        if (validationFailure) {
          throw new RadioMetadataValidationError(validationFailure);
        }
        try {
          return await context.fetchFollowingPublicRedirects(input, init);
        } catch (error) {
          if (error instanceof RadioMetadataValidationError) {
            validationFailure ??= error.reason;
          }
          throw error;
        }
      }
    : context.fetchFollowingPublicRedirects;

  const effect = withWallClock(
    Radio.getLiveStatus(target, {
      ...options,
      timeoutMs: context.timeoutMs,
    }).pipe(
      Effect.provideService(SourceRequestConfig, {
        timeoutMs: context.timeoutMs,
      }),
      Effect.map((status): ProviderCallOutcome =>
        status ? { kind: "status", status } : { kind: "empty" }
      ),
      Effect.catchTags({
        Blocked: (error) =>
          Effect.succeed<ProviderCallOutcome>({ error, kind: "error" }),
        InvalidInput: (error) =>
          Effect.succeed<ProviderCallOutcome>({ error, kind: "error" }),
        NetworkError: (error) =>
          Effect.succeed<ProviderCallOutcome>({ error, kind: "error" }),
        NotFound: (error) =>
          Effect.succeed<ProviderCallOutcome>({ error, kind: "error" }),
        PlaybackUnavailable: (error) =>
          Effect.succeed<ProviderCallOutcome>({ error, kind: "error" }),
        RateLimited: (error) =>
          Effect.succeed<ProviderCallOutcome>({ error, kind: "error" }),
        SchemaDrift: (error) =>
          Effect.succeed<ProviderCallOutcome>({ error, kind: "error" }),
        Upstream: (error) =>
          Effect.succeed<ProviderCallOutcome>({ error, kind: "error" }),
      })
    ),
    context.now
  );

  const outcome = await runSourceEffect(effect, {
    fetch: probeFetch,
    signal: context.signal,
  });
  return validationFailure
    ? { kind: "validation-error", reason: validationFailure }
    : outcome;
}

function mapSourceErrorToResponse(
  error: SourceError
): Extract<RadioMetadataResponse, { ok: false }> {
  if (isTimeoutSourceError(error)) {
    return errorResponse(
      "RADIO_METADATA_TIMEOUT",
      "Timed out while reading radio metadata"
    );
  }
  switch (error._tag) {
    case "InvalidInput": {
      return errorResponse("RADIO_METADATA_INVALID_URL", error.message);
    }
    case "Blocked": {
      return error.reason === "ssrf"
        ? errorResponse(
            "RADIO_METADATA_INTERNAL_ADDRESS",
            "Internal addresses are not allowed"
          )
        : errorResponse(
            "RADIO_METADATA_UPSTREAM_ERROR",
            "Metadata upstream returned an error"
          );
    }
    case "Upstream":
    case "RateLimited":
    case "NetworkError": {
      return errorResponse(
        "RADIO_METADATA_UPSTREAM_ERROR",
        "Metadata upstream returned an error"
      );
    }
    default: {
      return unsupportedMetadataResponse();
    }
  }
}

// Custom Airtime endpoints on a curated stream are probed as configured.
function usesCuratedAirtimeUrls(
  urls: readonly string[],
  curatedUrls: readonly string[] = []
): boolean {
  return urls.every((url) => curatedUrls.includes(url));
}

function curatedTargetForConfig(
  config: Exclude<RadioMetadataConfig, { kind: "none" }>
): string | null {
  switch (config.kind) {
    case "nts-live-api": {
      return config.channel === "2" ? "nts-2" : "nts-1";
    }
    case "lyl-api": {
      return "lyl";
    }
    case "hkcr-schedule": {
      return "hkcr";
    }
    case "radio-alhara-api": {
      return "alhara";
    }
    case "radio-blackout-api": {
      return "blackout";
    }
    case "resonance-extra-api": {
      return "resonance-extra";
    }
    default: {
      return null;
    }
  }
}

function toRadioNowPlaying(
  streamUrl: string,
  status: LiveStatus,
  fallbackSource: string
): RadioNowPlaying {
  const rawTitle =
    status.artist && status.title
      ? `${status.artist} - ${status.title}`
      : (status.title ?? status.artist ?? null);
  return {
    ...status,
    artworkUrl: status.images?.[0]?.url ?? null,
    rawTitle,
    source: status.metadataSource ?? fallbackSource,
    stationDescription: status.description ?? null,
    stationName: status.channelName ?? null,
    streamUrl,
  };
}

export function createRadioMetadataRetrieval({
  captureError: captureErrorImpl = captureError,
  fetchFollowingPublicRedirects,
  now = Date.now,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: RadioMetadataRetrievalDependencies) {
  const tryIcy = async (
    streamUrl: string,
    signal: AbortSignal,
    ttlMs = RADIO_METADATA_SUCCESS_TTL_MS
  ): Promise<RadioMetadataResponse | null> => {
    const outcome = await runLiveStatusProbe(
      streamUrl,
      { protocol: "icy", ttlMs },
      {
        fetchFollowingPublicRedirects,
        now,
        signal,
        timeoutMs,
      }
    );
    if (outcome.kind === "status") {
      return {
        data: toRadioNowPlaying(streamUrl, outcome.status, "icy"),
        ok: true,
      };
    }
    if (outcome.kind === "validation-error") {
      return validationErrorForReason(outcome.reason);
    }
    if (
      outcome.kind === "error" &&
      (outcome.error._tag === "Upstream" ||
        outcome.error._tag === "RateLimited" ||
        outcome.error._tag === "NetworkError" ||
        (outcome.error._tag === "Blocked" && outcome.error.reason === "ssrf"))
    ) {
      return mapSourceErrorToResponse(outcome.error);
    }
    return null;
  };

  const probeAirtimeEndpoints = async (
    streamUrl: string,
    urls: readonly string[],
    signal: AbortSignal
  ): Promise<ProviderCallOutcome> => {
    let lastOutcome: ProviderCallOutcome = { kind: "empty" };
    for (const endpointUrl of urls) {
      // biome-ignore lint/performance/noAwaitInLoops: probe Airtime endpoints in configured order
      const outcome = await runLiveStatusProbe(
        streamUrl,
        {
          endpoint: endpointUrl,
          protocol: "airtime-live-info",
          ttlMs: RADIO_METADATA_SUCCESS_TTL_MS,
        },
        {
          fetchFollowingPublicRedirects,
          now,
          signal,
          timeoutMs,
        }
      );
      if (outcome.kind === "status" || isFailClosedValidationOutcome(outcome)) {
        return outcome;
      }
      lastOutcome = outcome;
    }
    return lastOutcome;
  };

  const tryExternal = async (
    streamUrl: string,
    config: Exclude<
      RadioMetadataConfig,
      { kind: "none" | "icy" | "icecast-status" }
    >,
    signal: AbortSignal
  ): Promise<ProviderCallOutcome> => {
    if (config.kind === "airtime-live-info") {
      const curated = getCuratedStation(streamUrl);
      if (
        curated?.metadataKind === "airtime-live-info" &&
        usesCuratedAirtimeUrls(config.urls, curated.metadataUrls)
      ) {
        return await runLiveStatusProbe(
          curated.id,
          { ttlMs: RADIO_METADATA_SUCCESS_TTL_MS },
          {
            fetchFollowingPublicRedirects,
            now,
            signal,
            timeoutMs,
          }
        );
      }
      return await probeAirtimeEndpoints(streamUrl, config.urls, signal);
    }

    const curatedId = curatedTargetForConfig(config);
    if (curatedId) {
      return await runLiveStatusProbe(
        curatedId,
        { ttlMs: RADIO_METADATA_SUCCESS_TTL_MS },
        {
          fetchFollowingPublicRedirects,
          now,
          signal,
          timeoutMs,
        }
      );
    }

    if (config.kind === "azuracast-now-playing") {
      return await runLiveStatusProbe(
        streamUrl,
        {
          ...(config.url ? { endpoint: config.url } : {}),
          protocol: "azuracast-now-playing",
          ttlMs: RADIO_METADATA_SUCCESS_TTL_MS,
        },
        {
          fetchFollowingPublicRedirects,
          now,
          signal,
          timeoutMs,
        }
      );
    }

    if (config.kind === "shoutcast-status") {
      return await runLiveStatusProbe(
        streamUrl,
        {
          ...(config.url ? { endpoint: config.url } : {}),
          protocol: "shoutcast-status",
          ...(config.sid ? { sid: config.sid } : {}),
          ttlMs: RADIO_METADATA_SUCCESS_TTL_MS,
        },
        {
          fetchFollowingPublicRedirects,
          now,
          signal,
          timeoutMs,
        }
      );
    }

    return { kind: "empty" };
  };

  const retrieveWithSignal = async (
    streamUrl: string,
    config: Exclude<RadioMetadataConfig, { kind: "none" }>,
    signal: AbortSignal
  ): Promise<RadioMetadataResponse> => {
    switch (config.kind) {
      case "icecast-status": {
        const outcome = await runLiveStatusProbe(
          streamUrl,
          {
            ...(config.url ? { endpoint: config.url } : {}),
            protocol: "icecast-status",
            ttlMs: RADIO_METADATA_SUCCESS_TTL_MS,
          },
          {
            fetchFollowingPublicRedirects,
            now,
            signal,
            timeoutMs,
          }
        );
        if (outcome.kind === "status") {
          return {
            data: toRadioNowPlaying(
              streamUrl,
              outcome.status,
              "icecast-status-json"
            ),
            ok: true,
          };
        }
        if (outcome.kind === "validation-error") {
          return validationErrorForReason(outcome.reason);
        }
        return outcome.kind === "error"
          ? mapSourceErrorToResponse(outcome.error)
          : unsupportedMetadataResponse();
      }

      case "icy": {
        const icyResult = await tryIcy(streamUrl, signal);
        return icyResult ?? unsupportedMetadataResponse();
      }

      case "airtime-live-info":
      case "azuracast-now-playing":
      case "hkcr-schedule":
      case "lyl-api":
      case "shoutcast-status":
      case "nts-live-api":
      case "radio-alhara-api":
      case "radio-blackout-api":
      case "resonance-extra-api": {
        const externalOutcome = await tryExternal(streamUrl, config, signal);
        if (externalOutcome.kind === "status") {
          return {
            data: toRadioNowPlaying(
              streamUrl,
              externalOutcome.status,
              config.kind
            ),
            ok: true,
          };
        }
        if (externalOutcome.kind === "validation-error") {
          return validationErrorForReason(externalOutcome.reason);
        }
        if (isFailClosedValidationOutcome(externalOutcome)) {
          return externalOutcome.kind === "error"
            ? mapSourceErrorToResponse(externalOutcome.error)
            : unsupportedMetadataResponse();
        }

        const icyResult = await tryIcy(streamUrl, signal, ICY_FALLBACK_TTL_MS);
        if (
          icyResult?.ok ||
          (icyResult &&
            (icyResult.error.code === "RADIO_METADATA_UPSTREAM_ERROR" ||
              isValidationErrorCode(icyResult.error.code)))
        ) {
          return icyResult;
        }
        if (externalOutcome.kind === "error") {
          return mapSourceErrorToResponse(externalOutcome.error);
        }
        return unsupportedMetadataResponse();
      }

      default: {
        return unsupportedMetadataResponse();
      }
    }
  };

  const retrieve = async (
    streamUrl: string,
    config: Exclude<RadioMetadataConfig, { kind: "none" }>
  ): Promise<RadioMetadataResponse> => {
    const controller = new AbortController();
    // Each upstream request is bounded by SourceRequestConfig.timeoutMs;
    // keep a wider outer safety budget so best-effort enrichment timeouts
    // (like LYL episode details) can fall back cleanly before aborting the whole call.
    const outerTimeoutMs = Math.max(timeoutMs * 3, timeoutMs + 250);
    const timeoutId = setTimeout(() => {
      controller.abort(
        new DOMException("Radio metadata request timed out", "TimeoutError")
      );
    }, outerTimeoutMs);

    try {
      return await retrieveWithSignal(streamUrl, config, controller.signal);
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return errorResponse(
          "RADIO_METADATA_TIMEOUT",
          "Timed out while reading radio metadata"
        );
      }
      captureErrorImpl(error, {
        operation: "radio-metadata.resolve",
        surface: "api-route",
        tags: { endpoint: "radio-metadata", metadataKind: config.kind },
      });
      return errorResponse(
        "RADIO_METADATA_UPSTREAM_ERROR",
        "Failed to read radio metadata"
      );
    } finally {
      clearTimeout(timeoutId);
    }
  };

  return { retrieve };
}
