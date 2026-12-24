import { AppError, problemResponse } from "@avoid.quest/error";
import {
  fetchPublicHttpUrlWithValidatedRedirects,
  resolvePublicHostnameWithDoh,
} from "@avoid.quest/sources";
import type { FetchLike, PublicHostnameResolver } from "@avoid.quest/sources";

import { createProxyRequestPolicy } from "@/lib/proxy/request-policy";
import type { RateLimitEnv } from "@/lib/rate-limit";

/** Six seconds of the largest streams, and no more than that of anything else. */
export const STATION_SOUND_MAX_BYTES = 1_000_000;
const MAX_MS = 10_000;

const PLAYLIST = /^(?:application|audio)\/(?:vnd\.apple\.|x-)?mpegurl\b/iu;
const SOUND = /^(?:audio\/|application\/ogg\b|video\/(?:mp2t|mp4)\b)/iu;

type PublicFetch = (url: string, init: RequestInit) => Promise<Response>;

/** A fetch that only reaches public addresses, on every redirect too. */
export function createPublicFetch(
  fetchImpl: FetchLike,
  resolveHostname: PublicHostnameResolver
): PublicFetch {
  return async (url, init) => {
    const result = await fetchPublicHttpUrlWithValidatedRedirects({
      fetchImpl,
      init,
      resolveHostname,
      url,
    });
    if (!result.ok) {
      throw new Error(`Refused address: ${result.failure.reason}`);
    }
    return result.response;
  };
}

const fetchPublic = createPublicFetch(
  (input, init) => globalThis.fetch(input, init),
  resolvePublicHostnameWithDoh
);

const refuse = (requestId: string, status: number, code: string) =>
  problemResponse(
    new AppError({
      category: status === 502 ? "dependency" : "validation",
      code: `STATION_SOUND_${code}`,
      expected: true,
      safeMessage: "Couldn't listen to this address",
      status,
    }),
    { requestId }
  );

/** Its own limiter: each request is worth up to a megabyte. */
export type StationSoundEnv = {
  readonly "station-sound-rate-limit"?: RateLimitEnv["proxy-rate-limit"];
};

/** Lets the first bytes through, then closes the station's connection. */
function beginning(): TransformStream<Uint8Array, Uint8Array> {
  let left = STATION_SOUND_MAX_BYTES;
  return new TransformStream({
    transform(chunk, controller) {
      controller.enqueue(chunk.subarray(0, left));
      left -= chunk.byteLength;
      if (left <= 0) {
        controller.terminate();
      }
    },
  });
}

/**
 * `GET /api/station-sound?url=`: a few seconds of a station for Radio's own page, which finds the
 * song in them. For servers that allow no other site or aren't https. Not a proxy to listen
 * through: public addresses and sound only, and one short piece at a time.
 */
export function handleStationSoundRequest(
  request: Request,
  env: StationSoundEnv,
  fetchUpstream: PublicFetch = fetchPublic
): Promise<Response> {
  return createProxyRequestPolicy().run({
    env: { "proxy-rate-limit": env["station-sound-rate-limit"] },
    fallback: {
      category: "infrastructure",
      code: "STATION_SOUND_INTERNAL_ERROR",
      expected: false,
      safeMessage: "Internal server error",
      status: 500,
    },
    identifier: "station-sound",
    operation: "station-sound.GET",
    request,
    run: async ({ requestId }) => {
      // A page can't set or leave out this header.
      if (request.headers.get("sec-fetch-site") !== "same-origin") {
        return refuse(requestId, 403, "CROSS_ORIGIN");
      }
      const url = new URL(request.url).searchParams.get("url");
      if (!url) {
        return refuse(requestId, 400, "URL_REQUIRED");
      }
      let upstream: Response;
      try {
        upstream = await fetchUpstream(url, {
          headers: { Accept: "audio/*,*/*;q=0.1", "Icy-MetaData": "0" },
          signal: AbortSignal.any([
            request.signal,
            AbortSignal.timeout(MAX_MS),
          ]),
        });
      } catch {
        return refuse(requestId, 502, "UNREACHABLE");
      }
      const type = upstream.headers.get("content-type") ?? "";
      const isPlaylist = PLAYLIST.test(type);
      if (!(upstream.ok && upstream.body && (isPlaylist || SOUND.test(type)))) {
        await upstream.body?.cancel();
        return refuse(requestId, 502, "NO_SOUND");
      }
      return new Response(upstream.body.pipeThrough(beginning()), {
        headers: {
          "Cache-Control": "no-store",
          "Content-Disposition": "attachment",
          "Content-Type": isPlaylist
            ? "application/vnd.apple.mpegurl"
            : "application/octet-stream",
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-Content-Type-Options": "nosniff",
          "x-request-id": requestId,
        },
      });
    },
  });
}
