import { SourceRequestConfig } from "@avoid.quest/sources";
import type { BroadcastProgramme } from "@avoid.quest/sources";
import { getCuratedStation, Radio } from "@avoid.quest/sources/radio";
import { Effect } from "effect";

import { radios } from "@/lib/const";
import { getPublicKodiStations } from "@/lib/kodi-playlist";
import { runtime as workerRuntime } from "@/lib/worker-runtime";
import { renderXmltv } from "@/lib/xmltv";

import { cacheMetadata } from "./cache";
import type { MetadataCache } from "./cache";
import { normalizeProgrammes } from "./programmes";
import type { MetadataRuntime } from "./retrieval";

const GUIDE_TTL_SECONDS = 300;
const GUIDE_TIMEOUT_MS = 10_000;
const PROVIDER_TIMEOUT_MS = 5000;
const CONCURRENCY = 3;
const MAX_RESPONSE_BYTES = 1024 * 1024;
type GuideDependencies = {
  cache?: MetadataCache;
  now?: () => number;
  runtime?: MetadataRuntime;
  /** Shorter budgets let tests exercise cancellation without waiting seconds. */
  timeoutMs?: number;
  providerTimeoutMs?: number;
};

type GuideSnapshot = { xml: string; expiresAt: number };

/** A fixed catalog export: request parameters cannot select a provider or URL. */
export function createRadioGuide({
  cache,
  now = Date.now,
  runtime = workerRuntime,
  timeoutMs = GUIDE_TIMEOUT_MS,
  providerTimeoutMs = PROVIDER_TIMEOUT_MS,
}: GuideDependencies = {}) {
  const stations = getPublicKodiStations(radios);
  let cached: GuideSnapshot | undefined;

  /** A channel's programmes; a failed, slow or broken source leaves it with none. */
  function channelProgrammes(stationId: string, sampledAt: number) {
    const curated = getCuratedStation(stationId);
    if (!curated?.supportsProgrammes) {
      return Effect.succeed<BroadcastProgramme[]>([]);
    }
    return Radio.Radio.use((radio) =>
      radio.getSchedule(curated.id, {
        timeoutMs: providerTimeoutMs,
        ttlMs: GUIDE_TTL_SECONDS * 1000,
      })
    ).pipe(
      Effect.provideService(SourceRequestConfig, {
        maxBytes: MAX_RESPONSE_BYTES,
        timeoutMs: providerTimeoutMs,
      }),
      Effect.timeout(providerTimeoutMs),
      Effect.map((programmes) => normalizeProgrammes(programmes, sampledAt)),
      Effect.orElseSucceed((): BroadcastProgramme[] => []),
      // A defect in one source must not fail the other channels.
      Effect.catchDefect(() => Effect.succeed<BroadcastProgramme[]>([]))
    );
  }

  async function retrieve(): Promise<GuideSnapshot> {
    const sampledAt = now();
    const schedules = new Map<string, BroadcastProgramme[]>();
    // Three channels at a time; past the deadline, the rest have none.
    await runtime.runPromise(
      Effect.forEach(
        stations,
        (station) =>
          Effect.map(channelProgrammes(station.id, sampledAt), (programmes) => {
            schedules.set(station.id, programmes);
          }),
        { concurrency: CONCURRENCY, discard: true }
      ).pipe(Effect.timeout(timeoutMs), Effect.ignore)
    );
    return {
      expiresAt: sampledAt + GUIDE_TTL_SECONDS * 1000,
      xml: renderXmltv(stations, schedules, sampledAt),
    };
  }

  async function getSnapshot(): Promise<GuideSnapshot> {
    if (cached && cached.expiresAt > now()) {
      return cached;
    }
    const snapshot = await cacheMetadata({
      cache,
      expiresAt: (entry) => entry.expiresAt,
      key: ["xmltv-v3", stations, radios.map((radio) => radio.metadataConfig)],
      now,
      retrieve,
      ttl: GUIDE_TTL_SECONDS,
    });
    cached = snapshot;
    return snapshot;
  }

  return {
    async handle(): Promise<Response> {
      const snapshot = await getSnapshot();
      return new Response(snapshot.xml, {
        headers: {
          "Cache-Control": `public, max-age=${Math.max(0, Math.floor((snapshot.expiresAt - now()) / 1000))}`,
          "Content-Type": "application/xml; charset=utf-8",
        },
      });
    },
  };
}
