import { captureError } from "@avoid.quest/error";
import { Session } from "@avoid.quest/sources";
import type { LiveStatus, SourceError } from "@avoid.quest/sources";
import { Effect } from "effect";

import { radios } from "@/lib/const";
import { findPublicRadio } from "@/lib/kodi-playlist";
import { validatePublicStreamUrl } from "@/lib/proxy/url-policy";
import type {
  StreamUrlValidationFailure,
  StreamUrlValidationResult,
} from "@/lib/proxy/url-policy";
import { makeMetadataRuntime, metadataRuntime } from "@/lib/worker-runtime";

import { readNowPlaying } from "./now-playing";
import type { NowPlayingConfig } from "./now-playing";
import type {
  RadioMetadataErrorCode,
  RadioMetadataResponse,
  RadioNowPlaying,
} from "./types";

const MAX_METADATA_URLS = 5;
const SHOUTCAST_SID_PATTERN = /^\d{1,5}$/u;
const TIMEOUT_PATTERN = /timed?\s*out|abort/iu;

type RadioMetadataWorkflowContext = {
  origin: string;
  request: Request;
  requestId: string;
};

type RadioMetadataWorkflowDependencies = {
  captureError?: typeof captureError;
  fetchImpl?: typeof fetch;
  store?: Session.StoreShape | null;
};

type FailedResponse = Extract<RadioMetadataResponse, { ok: false }>;

function errorResponse(
  code: RadioMetadataErrorCode,
  message: string
): FailedResponse {
  return { error: { code, message }, ok: false };
}

function invalidStreamResponse(
  reason: StreamUrlValidationFailure
): FailedResponse {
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
    default: {
      return errorResponse("RADIO_METADATA_INVALID_URL", "Invalid stream URL");
    }
  }
}

function nothingFoundResponse(): FailedResponse {
  return errorResponse(
    "RADIO_METADATA_UNSUPPORTED",
    "No standard now-playing metadata was found for this stream"
  );
}

function failedReadResponse(error: SourceError): FailedResponse {
  switch (error._tag) {
    case "Blocked": {
      return error.reason === "ssrf"
        ? invalidStreamResponse("internal-address")
        : nothingFoundResponse();
    }
    // The address answered, but there is nothing to read there.
    case "NotFound":
    case "PlaybackUnavailable":
    case "SchemaDrift": {
      return nothingFoundResponse();
    }
    case "InvalidInput": {
      return errorResponse("RADIO_METADATA_INVALID_URL", error.message);
    }
    default: {
      return error._tag === "NetworkError" &&
        TIMEOUT_PATTERN.test(error.message)
        ? errorResponse(
            "RADIO_METADATA_TIMEOUT",
            "Timed out while reading radio metadata"
          )
        : errorResponse(
            "RADIO_METADATA_UPSTREAM_ERROR",
            "Metadata upstream returned an error"
          );
    }
  }
}

function toRadioNowPlaying(
  streamUrl: string,
  status: LiveStatus,
  kind: NowPlayingConfig["kind"]
): RadioNowPlaying {
  const rawTitle =
    status.artist && status.title
      ? `${status.artist} - ${status.title}`
      : (status.title ?? status.artist ?? null);
  return {
    ...status,
    artworkUrl: status.images?.[0]?.url ?? null,
    rawTitle,
    source: status.metadataSource ?? kind,
    stationDescription: status.description ?? null,
    stationName: status.channelName ?? null,
    streamUrl,
  };
}

function statusForError(code: RadioMetadataErrorCode): number {
  switch (code) {
    case "RADIO_METADATA_URL_REQUIRED":
    case "RADIO_METADATA_INVALID_URL":
    case "RADIO_METADATA_INTERNAL_ADDRESS":
    case "RADIO_METADATA_HOSTNAME_RESOLUTION_FAILED": {
      return 400;
    }
    case "RADIO_METADATA_TIMEOUT": {
      return 504;
    }
    case "RADIO_METADATA_UPSTREAM_ERROR": {
      return 502;
    }
    case "RADIO_METADATA_UNSUPPORTED": {
      return 200;
    }
    default: {
      return 500;
    }
  }
}

function jsonResponse(
  response: RadioMetadataResponse,
  origin: string,
  requestId: string,
  status = response.ok ? 200 : statusForError(response.error.code)
): Response {
  const payload = response.ok
    ? {
        ...response,
        refreshAfterMs: Math.max(0, response.data.expiresAt - Date.now()),
      }
    : response;
  return Response.json(payload, {
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Cache-Control": "private, no-store",
      "x-request-id": requestId,
    },
    status,
  });
}

type MetadataConfigResult =
  | { ok: true; config: NowPlayingConfig }
  | { ok: false; response: FailedResponse };

function validateOptionalPublicUrl(
  url: string | null
): StreamUrlValidationResult | null {
  return url ? validatePublicStreamUrl(url) : null;
}

function invalidConfigResponse(
  message = "Invalid metadata configuration"
): MetadataConfigResult {
  return {
    ok: false,
    response: errorResponse("RADIO_METADATA_INVALID_URL", message),
  };
}

function parseAirtimeConfig(params: URLSearchParams): MetadataConfigResult {
  const urls = params.getAll("metadataUrl");
  const uniqueUrls = [...new Set(urls)];
  if (
    urls.length === 0 ||
    urls.length > MAX_METADATA_URLS ||
    uniqueUrls.length !== urls.length
  ) {
    return invalidConfigResponse();
  }

  const validatedUrls = uniqueUrls.flatMap((url) => {
    const validation = validatePublicStreamUrl(url);
    return validation.ok ? [validation.url] : [];
  });
  if (validatedUrls.length !== uniqueUrls.length) {
    return invalidConfigResponse();
  }
  return {
    config: { kind: "airtime-live-info", urls: validatedUrls },
    ok: true,
  };
}

function parseMetadataUrlConfig(
  kind: "azuracast-now-playing" | "icecast-status",
  params: URLSearchParams
): MetadataConfigResult {
  const metadataUrl = validateOptionalPublicUrl(params.get("metadataUrl"));
  if (metadataUrl && !metadataUrl.ok) {
    return invalidConfigResponse();
  }
  return { config: { kind, url: metadataUrl?.url }, ok: true };
}

function parseShoutcastConfig(params: URLSearchParams): MetadataConfigResult {
  const metadataUrl = validateOptionalPublicUrl(params.get("metadataUrl"));
  if (metadataUrl && !metadataUrl.ok) {
    return invalidConfigResponse();
  }
  const sid = params.get("sid")?.trim() || undefined;
  if (sid && !SHOUTCAST_SID_PATTERN.test(sid)) {
    return invalidConfigResponse("Invalid SHOUTcast stream id");
  }
  return {
    config: { kind: "shoutcast-status", sid, url: metadataUrl?.url },
    ok: true,
  };
}

function unsupportedConfigResponse(): MetadataConfigResult {
  return {
    ok: false,
    response: errorResponse(
      "RADIO_METADATA_UNSUPPORTED",
      "No metadata source is configured for this stream"
    ),
  };
}

function parseMetadataConfig(params: URLSearchParams): MetadataConfigResult {
  const kind = params.get("kind");
  switch (kind) {
    case "icecast-status": {
      return parseMetadataUrlConfig(kind, params);
    }
    case "airtime-live-info": {
      return parseAirtimeConfig(params);
    }
    case "azuracast-now-playing": {
      return parseMetadataUrlConfig(kind, params);
    }
    case "shoutcast-status": {
      return parseShoutcastConfig(params);
    }
    case "nts-live-api": {
      const channel = params.get("channel");
      if (channel !== "1" && channel !== "2") {
        return invalidConfigResponse("Invalid NTS channel");
      }
      return { config: { channel, kind }, ok: true };
    }
    case "hkcr-schedule":
    case "lyl-api":
    case "radio-alhara-api":
    case "radio-blackout-api":
    case "resonance-extra-api": {
      return { config: { kind }, ok: true };
    }
    case "icy": {
      return { config: { kind }, ok: true };
    }
    case "none":
    case null: {
      return unsupportedConfigResponse();
    }
    default: {
      return invalidConfigResponse("Unsupported metadata source");
    }
  }
}

export function createRadioMetadataWorkflow({
  captureError: captureErrorImpl = captureError,
  fetchImpl,
  store = null,
}: RadioMetadataWorkflowDependencies = {}) {
  const runtime = fetchImpl ? makeMetadataRuntime(fetchImpl) : metadataRuntime;

  const read = async (
    streamUrl: string,
    config: NowPlayingConfig
  ): Promise<RadioMetadataResponse> => {
    try {
      return await runtime.runPromise(
        readNowPlaying(streamUrl, config).pipe(
          Effect.match({
            onFailure: failedReadResponse,
            onSuccess: (status): RadioMetadataResponse =>
              status
                ? {
                    data: toRadioNowPlaying(streamUrl, status, config.kind),
                    ok: true,
                  }
                : nothingFoundResponse(),
          }),
          Effect.provideService(Session.Store, store)
        )
      );
    } catch (error) {
      captureErrorImpl(error, {
        operation: "radio-metadata.resolve",
        surface: "api-route",
        tags: { endpoint: "radio-metadata", metadataKind: config.kind },
      });
      return errorResponse(
        "RADIO_METADATA_UPSTREAM_ERROR",
        "Failed to read radio metadata"
      );
    }
  };

  const handle = async ({
    origin,
    request,
    requestId,
  }: RadioMetadataWorkflowContext): Promise<Response> => {
    const params = new URL(request.url).searchParams;
    const stationId = params.get("stationId");
    const station =
      stationId === null ? undefined : findPublicRadio(radios, stationId);
    if (stationId !== null && !station) {
      return jsonResponse(
        errorResponse("RADIO_METADATA_UNSUPPORTED", "Public station not found"),
        origin,
        requestId,
        404
      );
    }
    const validation = validatePublicStreamUrl(
      station ? station.streamUrl : params.get("url")
    );
    if (!validation.ok) {
      return jsonResponse(
        invalidStreamResponse(validation.reason),
        origin,
        requestId
      );
    }

    let config: MetadataConfigResult;
    if (station) {
      config =
        station.metadataConfig && station.metadataConfig.kind !== "none"
          ? { config: station.metadataConfig, ok: true }
          : unsupportedConfigResponse();
    } else {
      config = parseMetadataConfig(params);
    }
    return jsonResponse(
      config.ok ? await read(validation.url, config.config) : config.response,
      origin,
      requestId
    );
  };

  return { handle };
}
