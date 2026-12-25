import { describe, expect, test } from "bun:test";

import { AudioCaptureError } from "@avoid.quest/media";

import {
  DisplayAudioError,
  isDisplayAudioCancel,
  mapCaptureError,
} from "./display-audio";

const failed = (
  code: AudioCaptureError["code"],
  more: { cancelled?: boolean } = {}
) => mapCaptureError(new AudioCaptureError({ code, message: code, ...more }));

describe("sharing a tab's sound", () => {
  test("a closed picker is no failure", () => {
    const closed = failed("PERMISSION_DENIED", { cancelled: true });
    expect(isDisplayAudioCancel(closed)).toBe(true);
    expect(isDisplayAudioCancel(failed("PERMISSION_DENIED"))).toBe(false);
  });

  test.each([
    ["USER_GESTURE_REQUIRED", "must start from a click"],
    ["UNSUPPORTED", "Use desktop Chrome or Edge"],
    ["INVALID_SURFACE", "Share a browser tab"],
    ["NO_AUDIO_TRACK", "enable Share tab audio"],
  ] as const)("%s says what to do", (code, words) => {
    const error = failed(code);
    expect(error).toBeInstanceOf(DisplayAudioError);
    expect(error.message).toContain(words);
    expect(isDisplayAudioCancel(error)).toBe(false);
  });
});
