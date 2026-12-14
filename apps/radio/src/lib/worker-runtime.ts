import { PublicDns } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Radio } from "@avoid.quest/sources/radio";
import { RadioBrowser } from "@avoid.quest/sources/radio-browser";
import { RadioGarden } from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { Spotify } from "@avoid.quest/sources/spotify";
import { Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { BANDCAMP_RELAY_BASE_URLS } from "@/lib/bandcamp-relays";

/**
 * Now-playing and guide lookups take any configured URL, so every request,
 * each of up to five redirect hops too, must resolve to a public address.
 */
export const metadataLayer = Radio.layer.pipe(
  Layer.provide(
    Layer.effect(
      HttpClient.HttpClient,
      Effect.gen(function* () {
        const dns = yield* PublicDns.PublicDns;
        const client = yield* HttpClient.HttpClient;
        return HttpClient.followRedirects(dns.guard(client), 5);
      })
    )
  ),
  Layer.provide(PublicDns.layer),
  // A client of its own: it keeps the `RequestInit` it is built with, and a
  // shared `FetchHttpClient.layer` is built once, for whichever layer is first.
  Layer.provide(Layer.fresh(FetchHttpClient.layer)),
  Layer.provide(
    Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })
  )
);

/** One per isolate, so the metadata API and the guide share Radio's cache. */
export const runtime = ManagedRuntime.make(
  Layer.mergeAll(
    Bandcamp.layer,
    Mixcloud.layer,
    PublicDns.layer,
    RadioBrowser.layer,
    RadioGarden.layer,
    SoundCloud.layer,
    Spotify.layer
  ).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.merge(metadataLayer),
    Layer.merge(Layer.succeed(Bandcamp.Relays, BANDCAMP_RELAY_BASE_URLS))
  )
);
