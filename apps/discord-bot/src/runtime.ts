import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { NodePinnedHttpLayer } from "@avoid.quest/sources/node";
import { Radio } from "@avoid.quest/sources/radio";
import { RadioGarden } from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { YouTube } from "@avoid.quest/sources/youtube";
import { Effect, Layer, ManagedRuntime } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { config } from "./config.js";

// Sockets pinned to public addresses; the bot's Invidious may want basic auth.
const http = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(HttpClient.HttpClient, (client) => {
    const auth = config.invidiousAuth();
    const origin = URL.parse(config.invidiousInstanceUrl())?.origin;
    const authorization = `Basic ${Buffer.from(auth ?? "").toString("base64")}`;
    return HttpClient.mapRequest(client, (request) =>
      auth &&
      URL.parse(request.url)?.origin === origin &&
      request.headers.authorization === undefined
        ? HttpClientRequest.setHeader(request, "authorization", authorization)
        : request
    );
  })
).pipe(Layer.provide(NodePinnedHttpLayer));

export const runtime = ManagedRuntime.make(
  Layer.mergeAll(
    Bandcamp.layer,
    Mixcloud.layer,
    Radio.layer,
    RadioGarden.layer,
    SoundCloud.layer,
    YouTube.layer
  ).pipe(
    Layer.provide(http),
    Layer.merge(
      Layer.sync(YouTube.Servers, () => [
        { kind: "invidious" as const, url: config.invidiousInstanceUrl() },
      ])
    )
  )
);
