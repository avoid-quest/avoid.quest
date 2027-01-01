import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { AudioUnsupportedError } from "@avoid.quest/media";
import { Effect } from "effect";

import { modes } from "@/lib/player/current";
import { standIn } from "@/lib/test-values";

import { identifySound } from "./identify-sound";

/** Nobody answers there, and no request leaves this computer. */
const NOWHERE = "http://127.0.0.1:1/";
const realLocation = Object.getOwnPropertyDescriptor(globalThis, "location");

/** A channel that plays from `url` by itself, or without one through Web Audio. */
function play(url: string | undefined) {
  const tap = mock((_channel: string) =>
    Effect.fail(new AudioUnsupportedError({ feature: "", message: "" }))
  );
  modes.player = standIn<NonNullable<typeof modes.player>>({
    state: {
      channels: { single: { item: { id: "sound" }, url } },
      outputs: {},
    },
    tap,
    time: () => 0,
  });
  return tap;
}
const ask = () =>
  identifySound("sound", () => undefined, new AbortController().signal);

beforeEach(() => {
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL(NOWHERE),
  });
});
afterEach(() => {
  modes.player = undefined;
  if (realLocation) {
    Object.defineProperty(globalThis, "location", realLocation);
  } else {
    Reflect.deleteProperty(globalThis, "location");
  }
});

test("what plays by itself is never taken into Web Audio, where a locked phone would stop it", async () => {
  const tap = play(`${NOWHERE}one.mp3`);
  await expect(ask()).rejects.toMatchObject({ code: "RECOGNIZE_UNSUPPORTED" });
  expect(tap).not.toHaveBeenCalled();
});

test("what is in Web Audio anyway is heard there", async () => {
  const tap = play(undefined);
  await expect(ask()).rejects.toMatchObject({ code: "RECOGNIZE_UNSUPPORTED" });
  expect(tap).toHaveBeenCalledWith("single");
});
