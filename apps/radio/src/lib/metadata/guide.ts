import { runSourceEffect, SourceRequestConfig } from "@avoid.quest/sources";
import type { BroadcastProgramme } from "@avoid.quest/sources";
import { getCuratedStation, Radio } from "@avoid.quest/sources/radio";
import { Effect } from "effect";

import { radios } from "@/lib/const";
import { getPublicKodiStations } from "@/lib/kodi-playlist";
import { renderXmltv } from "@/lib/xmltv";

import { cacheMetadata } from "./cache";
import type { MetadataCache } from "./cache";
import { normalizeProgrammes } from "./programmes";
import { withWallClock } from "./retrieval";
import {
  createMetadataUpstreamFetch,
  metadataUpstreamFetch,
} from "./upstream-fetch";

const GUIDE_TTL_SECONDS = 300;
const GUIDE_TIMEOUT_MS = 10_000;
const PROVIDER_TIMEOUT_MS = 5000;
const CONCURRENCY = 3;
const MAX_RESPONSE_BYTES = 1024 * 1024;
type GuideDependencies = {
  cache?: MetadataCache;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Shorter budgets let tests exercise cancellation without waiting seconds. */
  timeoutMs?: number;
  providerTimeoutMs?: number;
};

type GuideSnapshot = { xml: string; expiresAt: number };

/** A fixed catalog export: request parameters cannot select a provider or URL. */
export function createRadioGuide({
  cache,
  fetchImpl,
  now = Date.now,
  timeoutMs = GUIDE_TIMEOUT_MS,
  providerTimeoutMs = PROVIDER_TIMEOUT_MS,
}: GuideDependencies = {}) {
  const stations = getPublicKodiStations(radios);
  const upstream = fetchImpl
    ? createMetadataUpstreamFetch(fetchImpl)
    : metadataUpstreamFetch;
  let cached: GuideSnapshot | undefined;

  async function channelProgrammes(
    stationId: string,
    sampledAt: number,
    deadline: AbortSignal
  ): Promise<BroadcastProgramme[]> {
    const curated = getCuratedStation(stationId);
    if (!curated?.supportsProgrammes) {
      return [];
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([deadline, controller.signal]);
    const timer = setTimeout(() => controller.abort(), providerTimeoutMs);
    try {
      const programmes = await runSourceEffect(
        withWallClock(
          Radio.getSchedule(curated.id, {
            timeoutMs: providerTimeoutMs,
            ttlMs: GUIDE_TTL_SECONDS * 1000,
          }).pipe(
            Effect.provideService(SourceRequestConfig, {
              maxBytes: MAX_RESPONSE_BYTES,
              timeoutMs: providerTimeoutMs,
            }),
            Effect.orElseSucceed((): readonly BroadcastProgramme[] => [])
          ),
          now
        ),
        { fetch: upstream, signal }
      );
      return normalizeProgrammes(programmes, sampledAt);
    } catch {
      // A source failure leaves its channel intact with no programmes.
      return [];
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async function retrieve(): Promise<GuideSnapshot> {
    const sampledAt = now();
    const schedules = new Map<string, BroadcastProgramme[]>();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let cursor = 0;
    async function worker(): Promise<void> {
      while (cursor < stations.length && !controller.signal.aborted) {
        const station = stations[cursor];
        cursor += 1;
        if (station) {
          // biome-ignore lint/performance/noAwaitInLoops: Each of three workers handles one provider at a time to bound upstream concurrency.
          const programmes = await channelProgrammes(
            station.id,
            sampledAt,
            controller.signal
          );
          schedules.set(station.id, programmes);
        }
      }
    }
    try {
      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
      return {
        expiresAt: sampledAt + GUIDE_TTL_SECONDS * 1000,
        xml: renderXmltv(stations, schedules, sampledAt),
      };
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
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
