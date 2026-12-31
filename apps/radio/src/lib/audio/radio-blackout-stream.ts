import { Effect } from "effect";

import { runtime } from "@/lib/worker-runtime";

const RADIO_BLACKOUT_PRIMARY_UPSTREAM_URLS = [
  "http://s.streampunk.cc/blackout.mp3",
  "http://zeppelin.streampunk.cc/_stream/blackout.mp3",
] as const;

const RADIO_BLACKOUT_FALLBACK_UPSTREAM_URLS = [
  "http://s.streampunk.cc/blackout.ogg",
  "http://stream.radioblackout.org/blackout.ogg",
] as const;

const PRIMARY_UPSTREAM_TIMEOUT_MS = 4000;

type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;

type RadioBlackoutStreamOptions = {
  primaryTimeoutMs?: number;
};

async function fetchStream(
  url: string,
  signal: AbortSignal,
  fetchImpl: FetchLike
): Promise<Response> {
  const response = await fetchImpl(url, {
    headers: {
      Accept: "audio/mpeg,audio/ogg,audio/*;q=0.9,*/*;q=0.1",
      "Icy-MetaData": "0",
      "User-Agent": "avoid.quest-radio/1.0",
    },
    redirect: "follow",
    signal,
  });
  if (!(response.ok && response.body)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Radio BlackOut upstream returned ${response.status}`);
  }
  const contentType = response.headers.get("Content-Type")?.toLowerCase();
  if (contentType?.startsWith("text/")) {
    await response.body.cancel().catch(() => undefined);
    throw new Error(
      `Radio BlackOut upstream returned non-audio content type: ${contentType}`
    );
  }
  return response;
}

function streamResponseHeaders(
  upstream?: Response,
  defaultContentType = "audio/mpeg"
): Headers {
  return new Headers({
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
    "Content-Type": upstream?.headers.get("Content-Type") ?? defaultContentType,
    "X-Content-Type-Options": "nosniff",
  });
}

async function raceUpstreams(
  urls: readonly string[],
  requestSignal: AbortSignal,
  fetchImpl: FetchLike,
  timeoutMs?: number
): Promise<Response> {
  const attempts = urls.map((url) => ({
    controller: new AbortController(),
    url,
  }));
  const abortAll = () => {
    for (const attempt of attempts) {
      attempt.controller.abort();
    }
  };
  if (requestSignal.aborted) {
    abortAll();
    throw new Error("Radio BlackOut stream request was aborted");
  }
  requestSignal.addEventListener("abort", abortAll, { once: true });

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  if (timeoutMs !== undefined) {
    timer = setTimeout(() => {
      timedOut = true;
      abortAll();
    }, timeoutMs);
  }

  let winner: (typeof attempts)[number] | null = null;
  try {
    return await Promise.any(
      attempts.map(async (attempt) => {
        const response = await fetchStream(
          attempt.url,
          attempt.controller.signal,
          fetchImpl
        );
        if (winner === null && !requestSignal.aborted && !timedOut) {
          winner = attempt;
          clearTimer();
          for (const other of attempts) {
            if (other !== attempt) {
              other.controller.abort();
            }
          }
          return response;
        }
        await response.body?.cancel().catch(() => undefined);
        throw new Error("Radio BlackOut upstream superseded");
      })
    );
  } finally {
    clearTimer();
    if (winner === null) {
      requestSignal.removeEventListener("abort", abortAll);
      abortAll();
    }
  }
}

export async function handleRadioBlackoutStreamRequest(
  request: Request,
  fetchImpl: FetchLike = fetch,
  options?: RadioBlackoutStreamOptions
): Promise<Response> {
  if (request.method === "HEAD") {
    return new Response(null, { headers: streamResponseHeaders() });
  }

  const primaryTimeoutMs =
    options?.primaryTimeoutMs ?? PRIMARY_UPSTREAM_TIMEOUT_MS;

  try {
    let upstream: Response;
    let defaultContentType = "audio/mpeg";
    try {
      upstream = await raceUpstreams(
        RADIO_BLACKOUT_PRIMARY_UPSTREAM_URLS,
        request.signal,
        fetchImpl,
        primaryTimeoutMs
      );
    } catch (primaryError) {
      if (request.signal.aborted) {
        throw primaryError;
      }
      defaultContentType = "audio/ogg";
      upstream = await raceUpstreams(
        RADIO_BLACKOUT_FALLBACK_UPSTREAM_URLS,
        request.signal,
        fetchImpl
      );
    }
    return new Response(upstream.body, {
      headers: streamResponseHeaders(upstream, defaultContentType),
    });
  } catch (error) {
    await runtime.runPromise(
      Effect.logError("Radio BlackOut relay failed", error)
    );
    return new Response("Radio BlackOut upstream is unavailable", {
      headers: { "Cache-Control": "no-store" },
      status: 502,
    });
  }
}
