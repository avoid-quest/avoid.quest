import { afterEach, beforeEach, expect, test } from "bun:test";

import type { Event } from "@sentry/react";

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

const wordsOf = (event: Event | undefined) =>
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

test("playback keeps an error's words, but not those that name a file", async () => {
  for (const error of [
    new Error("HTTP 403"),
    new PrivateError("Failed to load audio file: My secret song.mp3"),
  ]) {
    capturePlaybackError(error, {
      errorCode: "PLAY_ERROR",
      errorMessage: "Couldn't play it",
      mode: "dj",
    });
  }
  const { events, text } = await sentry.finish();
  expect(events.flatMap(wordsOf)).toEqual(["HTTP 403", "playback failed"]);
  expect(text).not.toMatch(/secret/iu);
});
