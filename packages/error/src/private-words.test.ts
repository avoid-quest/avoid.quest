import { afterEach, beforeEach, expect, test } from "bun:test";

// biome-ignore lint/performance/noNamespaceImport: what nobody caught goes to the installed SDK itself
import * as Sentry from "@sentry/react";

import {
  AppError,
  captureError,
  capturePlaybackError,
  PrivateError,
} from "./index";
import { openSentry } from "./sent-events";

let sentry: ReturnType<typeof openSentry>;
beforeEach(() => {
  sentry = openSentry();
});
afterEach(() => sentry.finish());

const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("It didn't throw");
};

const play = (error: unknown) =>
  capturePlaybackError(error, {
    errorCode: "PLAY_ERROR",
    errorMessage: "Couldn't play it",
    mode: "dj",
  });

const wordsOf = (event: Sentry.Event | undefined) =>
  event?.exception?.values?.map(({ value }) => value);

test("a page tells which operation failed, of which kind and where, and none of the error's words", async () => {
  const damaged = '{"name":"My secret station"';
  const errors = [
    thrownBy(() => JSON.parse(damaged)),
    new Error("Missing local NAM model: My secret amp", {
      cause: new Error("My secret cause"),
    }),
    new AggregateError([new Error("My secret part")], "My secret sum"),
    new DOMException("My secret device", "NotReadableError"),
    "My secret rejection",
    { station: "My secret object" },
    new AppError({
      category: "dependency",
      cause: new Error("My secret inner"),
      code: "WRAPPED",
      safeMessage: "It didn't work",
    }),
  ];
  for (const error of errors) {
    captureError(error, { operation: "readRows", surface: "ui" });
  }
  const { events: told, text } = await sentry.finish();
  expect(told).toHaveLength(errors.length);
  expect(text).toContain("readRows failed");
  expect(text).not.toMatch(/secret/iu);
  for (const event of told) {
    expect(new Set(wordsOf(event))).toEqual(new Set(["readRows failed"]));
    expect(event.tags?.operation).toBe("readRows");
  }
  expect(told[0]?.exception?.values?.[0]?.type).toBe("SyntaxError");
  expect(
    told[0]?.exception?.values?.[0]?.stacktrace?.frames?.length
  ).toBeGreaterThan(0);
});

test("words are kept where they are needed, but for what quotes data and for addresses", async () => {
  play(new Error("HTTP 403 from https://my-secret.example/live?key=secret"));
  play(new Error("DNS returned no records for my-secret.example"));
  play(new Error("Blocked non-public IP: 10.20.30.40"));
  play(new TypeError("Failed to fetch (my-secret.example:8000)"));
  play(new TypeError("undefined is not an object (evaluating 'deck.player')"));
  play(new PrivateError("Failed to load audio file: My secret song.mp3"));
  play(thrownBy(() => JSON.parse("my secret list")));
  play(new Error("AudioContext remained suspended after resume()."));
  play(new Error("No answer for me@my-secret.example, twice."));
  const { events: told, text } = await sentry.finish();
  expect(text).not.toMatch(/secret|10\.20/iu);
  expect(told.flatMap(wordsOf)).toEqual([
    "HTTP 403 from [address]",
    "DNS returned no records for [address]",
    "Blocked non-public IP: [address]",
    "Failed to fetch ([address])",
    "undefined is not an object (evaluating 'deck.player')",
    "(left out, as it can quote data)",
    "(left out, as it can quote data)",
    "AudioContext remained suspended after resume().",
    "No answer for me@[address], twice.",
  ]);
});

test("a file of Radio's own that doesn't load is named, without what it was asked for", async () => {
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL("https://radio.example/"),
  });
  try {
    captureError(
      new TypeError(
        "Failed to fetch dynamically imported module: https://radio.example/assets/node.js?of=secret"
      ),
      { keepsWords: true, operation: "loadModeLifecycle", surface: "ui" }
    );
    const { events } = await sentry.finish();
    expect(events.flatMap(wordsOf)).toEqual([
      "Failed to fetch dynamically imported module: https://radio.example/assets/node.js",
    ]);
  } finally {
    Reflect.deleteProperty(globalThis, "location");
  }
});

test("what nobody caught goes through the same filter", async () => {
  Sentry.captureException(thrownBy(() => JSON.parse('{"a":"secret row"')));
  Sentry.captureException({ station: "secret object" });
  Sentry.captureException(new Error("No answer from http://secret.example/a"));
  const { events: told, text } = await sentry.finish();
  expect(told).toHaveLength(3);
  expect(text).not.toContain("secret");
});
