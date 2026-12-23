import { describe, expect, mock, test } from "bun:test";

import type { RecognizedSong } from "@avoid.quest/media/recognize";

import { createRecognitionController } from "./controller";
import type {
  RecognitionControllerOptions,
  RecognitionPhase,
} from "./controller";

const SONG: RecognizedSong = {
  artist: "Artist",
  provider: "shazam",
  title: "Song",
};

function setup() {
  const phases: RecognitionPhase[] = [];
  let finish: (song: RecognizedSong | null) => void = () => undefined;
  const identify = mock<RecognitionControllerOptions["identify"]>(
    (_soundId, signal, onPhase) =>
      new Promise((resolve, reject) => {
        onPhase("identifying");
        finish = resolve;
        signal.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError"))
        );
      })
  );
  const onResult = mock((_song: RecognizedSong | null) => undefined);
  const onError = mock((_error: unknown) => undefined);
  const controller = createRecognitionController({
    identify,
    onError,
    onPhase: (phase) => phases.push(phase),
    onResult,
  });
  return {
    controller,
    finish: (song: RecognizedSong | null) => finish(song),
    identify,
    onError,
    onResult,
    phases,
  };
}

describe("createRecognitionController", () => {
  test("a second panel's toggle cancels the running attempt instead of starting another", async () => {
    const { controller, identify, onError, onResult, phases } = setup();

    // Mobile panel starts; after a resize, the desktop panel toggles.
    const first = controller.toggle("sound-1");
    expect(controller.isBusy()).toBe(true);
    const second = controller.toggle("sound-1");
    await Promise.all([first, second]);

    expect(identify).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onResult).not.toHaveBeenCalled();
    expect(controller.isBusy()).toBe(false);
    expect(phases).toEqual(["listening", "identifying", "idle"]);
  });

  test("reports the match and returns to idle", async () => {
    const { controller, finish, onResult, phases } = setup();

    const pending = controller.toggle("sound-1");
    finish(SONG);
    await pending;

    expect(onResult).toHaveBeenCalledWith(SONG);
    expect(phases).toEqual(["listening", "identifying", "idle"]);
    expect(controller.isBusy()).toBe(false);
  });

  test("cancel aborts the running attempt", async () => {
    const { controller, identify, onError } = setup();

    const pending = controller.toggle("sound-1");
    controller.cancel();
    await pending;

    expect(identify.mock.calls[0]?.[1].aborted).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  test("does nothing without a sound", async () => {
    const { controller, identify, phases } = setup();

    await controller.toggle(null);

    expect(identify).not.toHaveBeenCalled();
    expect(phases).toEqual([]);
  });
});
