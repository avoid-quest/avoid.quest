import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import type { Radio } from "@/lib/audio";
import { keepOnAir, lastOnAir } from "@/lib/metadata/last-on-air";
import { getRadioMetadataConfig } from "@/lib/metadata/radio-config";
import { decodeRadioMetadataResponse } from "@/lib/metadata/response-decoder";
import type {
  LiveStatus,
  RadioMetadataConfig,
  RadioMetadataResponse,
} from "@/lib/metadata/types";

const RETRY_INTERVAL_MS = 60_000;
const PREVIEW_RETRY_INTERVAL_MS = 5 * 60_000;
/** A service may name the last song for a while: at most 120 requests an hour. */
const MIN_REFRESH_INTERVAL_MS = 30_000;

/**
 * The server says when what it told can change: when the show or the song
 * ends. A station that said nothing is asked again later, and one that isn't
 * playing much later.
 */
export function radioMetadataRefreshInterval(
  response: RadioMetadataResponse | undefined,
  dataUpdatedAt: number,
  now: number,
  { hasError = false, poll }: { hasError?: boolean; poll: boolean }
): number {
  if (hasError || !response?.ok || response.refreshAfterMs === undefined) {
    return poll ? RETRY_INTERVAL_MS : PREVIEW_RETRY_INTERVAL_MS;
  }
  return Math.max(
    MIN_REFRESH_INTERVAL_MS,
    response.refreshAfterMs - (now - dataUpdatedAt)
  );
}

export const radioMetadataKeys = {
  all: ["radio-metadata"] as const,
  stream: (
    url: string | undefined,
    metadataConfig: RadioMetadataConfig | undefined
  ) => [...radioMetadataKeys.all, url ?? "", metadataConfig ?? null] as const,
};

function isMetadataEligibleStreamUrl(
  streamUrl: string | undefined
): streamUrl is string {
  if (!streamUrl?.trim()) {
    return false;
  }
  try {
    const parsed = new URL(streamUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function fetchRadioMetadata(
  streamUrl: string,
  metadataConfig: Exclude<RadioMetadataConfig, { kind: "none" }>,
  signal: AbortSignal
): Promise<RadioMetadataResponse> {
  const params = new URLSearchParams({
    kind: metadataConfig.kind,
    url: streamUrl,
  });
  if ("url" in metadataConfig && metadataConfig.url) {
    params.set("metadataUrl", metadataConfig.url);
  }
  if ("urls" in metadataConfig) {
    for (const url of metadataConfig.urls) {
      params.append("metadataUrl", url);
    }
  }
  if ("channel" in metadataConfig) {
    params.set("channel", metadataConfig.channel);
  }
  if ("sid" in metadataConfig && metadataConfig.sid) {
    params.set("sid", metadataConfig.sid);
  }

  const response = await fetch(`/api/radio-metadata?${params.toString()}`, {
    headers: { Accept: "application/json" },
    signal,
  });
  const decoded = decodeRadioMetadataResponse(
    response,
    await readJson(response)
  );
  if (decoded.kind === "failure") {
    throw new Error(decoded.message);
  }
  if (decoded.response.ok) {
    keepOnAir(streamUrl, decoded.response.data);
  }
  return decoded.response;
}

function getUsableMetadataConfig(
  config: RadioMetadataConfig | undefined
): Exclude<RadioMetadataConfig, { kind: "none" }> | null {
  if (!config || config.kind === "none") {
    return null;
  }
  return config;
}

const isOver = ({ endsAt }: LiveStatus): boolean =>
  (endsAt ?? Number.POSITIVE_INFINITY) < Date.now();

function getMetadataErrorMessage(error: unknown): string | null {
  if (error instanceof Error) {
    return error.message;
  }
  return error ? "Failed to load radio metadata" : null;
}

export function useRadioMetadata({
  radio,
  poll,
  background = false,
  enabled: requested = true,
  visible = true,
}: {
  radio: Radio | null;
  poll: boolean;
  /** Poll in a hidden tab too, for a song that shows outside of it. */
  background?: boolean;
  enabled?: boolean;
  visible?: boolean;
}): {
  metadata: LiveStatus | null;
  isLoading: boolean;
  isSupported: boolean | null;
  error: string | null;
} {
  const streamUrl = radio?.streamUrl;
  const metadataConfig = getUsableMetadataConfig(getRadioMetadataConfig(radio));
  const isEligible =
    Boolean(metadataConfig) && isMetadataEligibleStreamUrl(streamUrl);
  const enabled = requested && isEligible;

  const query = useQuery({
    enabled: enabled && (poll || visible),
    gcTime: 60_000,
    queryFn: ({ signal }) => {
      if (!(metadataConfig && streamUrl)) {
        throw new Error("Missing radio metadata configuration");
      }
      return fetchRadioMetadata(streamUrl, metadataConfig, signal);
    },
    // Until the answer is there, what was on at the last visit and still is.
    placeholderData: (): RadioMetadataResponse | undefined => {
      const data = isEligible && streamUrl ? lastOnAir(streamUrl) : undefined;
      return data && { data, ok: true };
    },
    queryKey: radioMetadataKeys.stream(streamUrl, metadataConfig ?? undefined),
    refetchInterval: (current) => {
      if (!(enabled && (poll || visible))) {
        return false;
      }
      return radioMetadataRefreshInterval(
        current.state.data,
        current.state.dataUpdatedAt,
        Date.now(),
        { hasError: current.state.error !== null, poll }
      );
    },
    refetchIntervalInBackground: poll && background,
    refetchOnReconnect: poll,
    refetchOnWindowFocus: poll,
    retry: 1,
    staleTime: ({ state: { data } }) =>
      data?.ok
        ? (data.refreshAfterMs ?? MIN_REFRESH_INTERVAL_MS)
        : RETRY_INTERVAL_MS,
  });

  const { isFetching, isStale, refetch } = query;
  const wasPolling = useRef(poll);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the server: a station that starts to play asks at once when what is known of it is old
  useEffect(() => {
    const startedPolling = poll && !wasPolling.current;
    wasPolling.current = poll;

    if (startedPolling && enabled && isStale && !isFetching) {
      void refetch();
    }
  }, [enabled, isFetching, isStale, poll, refetch]);

  if (!isEligible) {
    return {
      error: null,
      isLoading: false,
      isSupported: false,
      metadata: null,
    };
  }

  const response = query.data;
  const unsupported = response && !response.ok;
  const isSupported = response ? response.ok : null;
  const error = getMetadataErrorMessage(query.error);
  const metadata = response?.ok ? response.data : null;

  return {
    error: unsupported ? null : error,
    isLoading: query.isLoading,
    isSupported,
    // While nobody says what came next, a show still ends when it said it would.
    metadata: error && metadata && isOver(metadata) ? null : metadata,
  };
}
