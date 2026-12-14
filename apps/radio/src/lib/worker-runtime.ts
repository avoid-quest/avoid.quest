import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Radio } from "@avoid.quest/sources/radio";
import { RadioBrowser } from "@avoid.quest/sources/radio-browser";
import { RadioGarden } from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { Spotify } from "@avoid.quest/sources/spotify";
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";

import { BANDCAMP_RELAY_BASE_URLS } from "@/lib/bandcamp-relays";
import { metadataUpstreamFetch } from "@/lib/metadata/upstream-fetch";

/** Now-playing and guide lookups: `fetch` checks every upstream hop. */
export function metadataLayer(
  fetch: typeof globalThis.fetch
): Layer.Layer<Radio.Radio> {
  return Radio.layer.pipe(
    // Fresh: the runtime below also builds this layer for the other sources,
    // without `fetch`, and a shared build would hand Radio that client.
    Layer.provide(Layer.fresh(FetchHttpClient.layer)),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))
  );
}

/** One per isolate, so the metadata API and the guide share Radio's cache. */
export const runtime = ManagedRuntime.make(
  Layer.mergeAll(
    Bandcamp.layer,
    Mixcloud.layer,
    RadioBrowser.layer,
    RadioGarden.layer,
    SoundCloud.layer,
    Spotify.layer
  ).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.merge(metadataLayer(metadataUpstreamFetch)),
    Layer.merge(Layer.succeed(Bandcamp.Relays, BANDCAMP_RELAY_BASE_URLS))
  )
);
