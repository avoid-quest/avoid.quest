import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { NodePinnedHttpLayer } from "@avoid.quest/sources/node-http";
import { Radio } from "@avoid.quest/sources/radio";
import { RadioGarden } from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { YouTube } from "@avoid.quest/sources/youtube";
import { Layer, ManagedRuntime } from "effect";
import { HttpClient } from "effect/http";

// Sockets pinned to public addresses.
export const runtime = ManagedRuntime.make(
  Layer.mergeAll(
    Bandcamp.layer,
    Mixcloud.layer,
    Radio.layer,
    RadioGarden.layer,
    SoundCloud.layer,
    YouTube.layer
  ).pipe(
    // Direct audio takes the same pinned client.
    Layer.provideMerge(NodePinnedHttpLayer),
    // Nothing collects the bot's traces, so no request sends trace headers.
    Layer.merge(Layer.succeed(HttpClient.TracerPropagationEnabled, false))
  )
);
