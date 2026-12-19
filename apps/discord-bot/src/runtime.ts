import { Session } from "@avoid.quest/sources";
import { NodePinnedHttpLayer } from "@avoid.quest/sources/node-http";
import { Effect, Layer, ManagedRuntime } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { config } from "./config.js";

const invidiousOrigin = URL.parse(config.invidiousInstanceUrl())?.origin;

function withInvidiousAuth(
  request: HttpClientRequest.HttpClientRequest
): HttpClientRequest.HttpClientRequest {
  const auth = config.invidiousAuth();
  if (
    !(auth && invidiousOrigin) ||
    request.headers.authorization !== undefined ||
    URL.parse(request.url)?.origin !== invidiousOrigin
  ) {
    return request;
  }
  return HttpClientRequest.setHeader(
    request,
    "authorization",
    `Basic ${Buffer.from(auth).toString("base64")}`
  );
}

/** Sockets pinned to public addresses; the bot's Invidious gets its credentials. */
const httpClient = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(HttpClient.HttpClient, HttpClient.mapRequest(withInvidiousAuth))
).pipe(Layer.provide(NodePinnedHttpLayer));

export const runtime = ManagedRuntime.make(
  Layer.mergeAll(Session.layer, httpClient)
);
