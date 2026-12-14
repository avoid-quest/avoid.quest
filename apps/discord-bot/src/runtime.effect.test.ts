import { YouTube } from "@avoid.quest/sources/youtube";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { runtime } from "./runtime.js";

describe("the bot's runtime", () => {
  it.effect("takes YouTube from Kit's DEFAULT_SERVERS, as Radio does", () =>
    Effect.gen(function* () {
      const servers = yield* Effect.promise(() =>
        runtime.runPromise(YouTube.Servers)
      );
      expect(servers).toEqual(YouTube.DEFAULT_SERVERS);
    })
  );
});
