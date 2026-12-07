const RADIO_BLACKOUT_PRIMARY_UPSTREAM_URLS = [
  "http://s.streampunk.cc/blackout.mp3",
  "http://zeppelin.streampunk.cc/_stream/blackout.mp3",
] as const;

const RADIO_BLACKOUT_FALLBACK_UPSTREAM_URLS = [
  "http://s.streampunk.cc/blackout.ogg",
  "http://stream.radioblackout.org/blackout.ogg",
] as const;

type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;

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
  const contentType = response.headers.get("Content-Type")?.toLowerCase();
  if (!(response.ok && response.body) || contentType?.startsWith("text/")) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Radio BlackOut upstream returned ${response.status}`);
  }
  return response;
}

function streamResponseHeaders(upstream?: Response): Headers {
  return new Headers({
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
    "Content-Type": upstream?.headers.get("Content-Type") ?? "audio/mpeg",
    "X-Content-Type-Options": "nosniff",
  });
}

async function raceUpstreams(
  urls: readonly string[],
  requestSignal: AbortSignal,
  fetchImpl: FetchLike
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

  let winner: (typeof attempts)[number] | null = null;
  try {
    return await Promise.any(
      attempts.map(async (attempt) => {
        const response = await fetchStream(
          attempt.url,
          attempt.controller.signal,
          fetchImpl
        );
        if (winner === null && !requestSignal.aborted) {
          winner = attempt;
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
    if (winner === null) {
      requestSignal.removeEventListener("abort", abortAll);
      abortAll();
    }
  }
}

export async function handleRadioBlackoutStreamRequest(
  request: Request,
  fetchImpl: FetchLike = fetch
): Promise<Response> {
  if (request.method === "HEAD") {
    return new Response(null, { headers: streamResponseHeaders() });
  }

  try {
    let upstream: Response;
    try {
      upstream = await raceUpstreams(
        RADIO_BLACKOUT_PRIMARY_UPSTREAM_URLS,
        request.signal,
        fetchImpl
      );
    } catch (primaryError) {
      if (request.signal.aborted) {
        throw primaryError;
      }
      upstream = await raceUpstreams(
        RADIO_BLACKOUT_FALLBACK_UPSTREAM_URLS,
        request.signal,
        fetchImpl
      );
    }
    return new Response(upstream.body, {
      headers: streamResponseHeaders(upstream),
    });
  } catch (error) {
    console.error("[radio-blackout-stream] HTTP relay failed", error);
    return new Response("Radio BlackOut upstream is unavailable", {
      headers: { "Cache-Control": "no-store" },
      status: 502,
    });
  }
}
