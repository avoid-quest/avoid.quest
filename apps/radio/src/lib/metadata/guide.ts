import { Session, SourceRequestConfig } from "@avoid.quest/sources";
import type { BroadcastProgramme } from "@avoid.quest/sources";
import { getCuratedStation, Radio } from "@avoid.quest/sources/radio";
import type { CuratedStation } from "@avoid.quest/sources/radio";
import { Clock, Effect, Schema } from "effect";

import { radios } from "@/lib/const";
import { getPublicKodiStations } from "@/lib/kodi-playlist";
import { makeMetadataRuntime, metadataRuntime } from "@/lib/worker-runtime";
import { renderXmltv } from "@/lib/xmltv";

const GUIDE_TTL_MS = 300_000;
const GUIDE_TIMEOUT_MS = 10_000;
const PROVIDER_TIMEOUT_MS = 5000;
const CONCURRENCY = 3;
const MAX_RESPONSE_BYTES = 1024 * 1024;

type GuideDependencies = {
  fetchImpl?: typeof fetch;
  /** Shorter budgets let tests exercise cancellation without waiting seconds. */
  providerTimeoutMs?: number;
  store?: Session.StoreShape | null;
  timeoutMs?: number;
};

const Guide = Schema.Struct({ expiresAt: Schema.Number, xml: Schema.String });

/** A fixed catalog export: request parameters cannot select a provider or URL. */
export function createRadioGuide({
  fetchImpl,
  providerTimeoutMs = PROVIDER_TIMEOUT_MS,
  store = null,
  timeoutMs = GUIDE_TIMEOUT_MS,
}: GuideDependencies = {}) {
  const stations = getPublicKodiStations(radios);
  const runtime = fetchImpl ? makeMetadataRuntime(fetchImpl) : metadataRuntime;
  // Both NTS channels are in one feed: read one after the other, it is asked once.
  const brands = Map.groupBy(
    stations.flatMap(({ id }) => {
      const curated = getCuratedStation(id);
      return curated?.supportsProgrammes ? [curated] : [];
    }),
    ({ brandId }) => brandId
  );

  const build = Effect.gen(function* () {
    const sampledAt = yield* Clock.currentTimeMillis;
    const schedules = new Map<string, readonly BroadcastProgramme[]>();
    const readSchedule = ({ id, publicId }: CuratedStation) =>
      Radio.getSchedule(id, { timeoutMs: providerTimeoutMs }).pipe(
        Effect.timeout(providerTimeoutMs),
        // A source failure leaves its channel intact with no programmes.
        Effect.orElseSucceed((): readonly BroadcastProgramme[] => []),
        Effect.map((programmes) => schedules.set(publicId, programmes))
      );
    yield* Effect.forEach(
      brands.values(),
      (channels) => Effect.forEach(channels, readSchedule),
      { concurrency: CONCURRENCY }
    ).pipe(Effect.timeoutOption(timeoutMs));
    return {
      expiresAt: sampledAt + GUIDE_TTL_MS,
      xml: renderXmltv(stations, schedules, sampledAt),
    };
  }).pipe(
    Effect.provideService(SourceRequestConfig, {
      maxBytes: MAX_RESPONSE_BYTES,
      timeoutMs: providerTimeoutMs,
    })
  );

  return {
    async handle(): Promise<Response> {
      const { expiresAt, xml } = await runtime.runPromise(
        Session.remember({
          key: `radio/xmltv ${JSON.stringify(stations)}`,
          load: build,
          schema: Guide,
          until: (guide) => guide.expiresAt,
        }).pipe(Effect.provideService(Session.Store, store))
      );
      const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
      return new Response(xml, {
        headers: {
          "Cache-Control": `public, max-age=${maxAge}`,
          "Content-Type": "application/xml; charset=utf-8",
        },
      });
    },
  };
}
