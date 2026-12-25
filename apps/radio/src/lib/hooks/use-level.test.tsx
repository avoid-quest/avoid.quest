import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import { cleanup, renderHook } from "@testing-library/react";

import { installAnimationTestEnvironment } from "@/components/radio/dj/shared/animation-test-utils";
import { AudioManager } from "@/lib/audio";
import type { MeterLevel } from "@/lib/audio/manager/meter-service";
import { getAudioContextManager } from "@/lib/audio/playback/audio-context";
import { onPlayer } from "@/lib/on-player/current";
import { onOwnEngine } from "@/lib/on-player/own-engine.test-helpers";
// biome-ignore lint/performance/noNamespaceImport: turn the switch on for one test
import * as playerSwitch from "@/lib/on-player/switch";

import { MASTER, useDeskLevel, useLevel } from "./use-level";

const LOUD: MeterLevel = {
  leftPeak: 0.8,
  leftRms: 0.4,
  rightPeak: 0.6,
  rightRms: 0.3,
};

describe("useLevel", () => {
  onOwnEngine();
  const audio = AudioManager.getInstance();
  const { subscribeMasterMeter, subscribeMeter } = audio;
  const listeners = new Map<string, (level: MeterLevel) => void>();
  const listen = (id: string, listener: (level: MeterLevel) => void) => {
    listeners.set(id, listener);
    return () => listeners.delete(id);
  };
  let clock: ReturnType<typeof installAnimationTestEnvironment>;
  let state = "running";

  beforeEach(() => {
    clock = installAnimationTestEnvironment();
    state = "running";
    Object.defineProperty(getAudioContextManager(), "state", {
      configurable: true,
      get: () => state,
    });
    audio.subscribeMeter = mock(listen);
    audio.subscribeMasterMeter = mock((listener) => listen("out", listener));
  });
  afterEach(() => {
    cleanup();
    clock.restore();
    listeners.clear();
    Object.assign(audio, { subscribeMasterMeter, subscribeMeter });
    Reflect.deleteProperty(getAudioContextManager(), "state");
  });

  test("measures a sound while it is there, and renders nothing for it", () => {
    let renders = 0;
    const { rerender, result, unmount } = renderHook(
      ({ soundId }: { soundId: string | null }) => {
        renders += 1;
        return useLevel(soundId);
      },
      { initialProps: { soundId: "a" as string | null } }
    );
    expect(result.current()).toBeUndefined();
    listeners.get("a")?.(LOUD);
    expect(result.current()).toEqual(LOUD);
    expect(renders).toBe(1);

    rerender({ soundId: "b" });
    expect([...listeners.keys()]).toEqual(["b"]);
    expect(result.current()).toBeUndefined();
    rerender({ soundId: null });
    expect(listeners.size).toBe(0);
    rerender({ soundId: "b" });
    unmount();
    expect(listeners.size).toBe(0);
  });

  test("is silent while the audio context stands still, not while the page is slow", () => {
    const { result } = renderHook(() => useLevel("a"));
    listeners.get("a")?.(LOUD);
    clock.advance(1000);
    expect(result.current()).toEqual(LOUD);
    state = "suspended";
    expect(result.current()).toBeUndefined();
  });

  test("MASTER is everything that plays", () => {
    const { result } = renderHook(() => useLevel(MASTER));
    listeners.get("out")?.(LOUD);
    expect(result.current()).toEqual(LOUD);
  });

  test("a patch on kit's player asks that, for a source by what it plays", () => {
    const isOn = spyOn(playerSwitch, "isOnPlayer").mockReturnValue(true);
    onPlayer.player = {
      level: (id: string) => (id === "n:a" || id === "main" ? LOUD : undefined),
      state: { channels: { "n:a": { item: { id: "song" } } } },
    } as unknown as NonNullable<typeof onPlayer.player>;
    try {
      const read = (id: string | null) =>
        renderHook(() => useLevel(id)).result.current();
      expect(read("song")).toEqual(LOUD);
      expect(read(MASTER)).toEqual(LOUD);
      expect(read("another")).toBeUndefined();
      expect(read(null)).toBeUndefined();
      expect(audio.subscribeMeter).not.toHaveBeenCalled();
    } finally {
      isOn.mockRestore();
      onPlayer.player = undefined;
    }
  });

  test("the desk on kit's player never asks the engine of today, and shows the level once it is on", () => {
    // The screen is there before DJ mode is.
    onPlayer.decks = {} as NonNullable<typeof onPlayer.decks>;
    try {
      const { result } = renderHook(() => useDeskLevel("main", MASTER));
      expect(result.current()).toBeUndefined();
      onPlayer.player = {
        level: (id: string) => (id === "main" ? LOUD : undefined),
      } as NonNullable<typeof onPlayer.player>;
      expect(result.current()).toEqual(LOUD);
      // A microphone goes past the main delay, by an output of its own.
      const quiet = { leftPeak: 0, leftRms: 0, rightPeak: 0.1, rightRms: 0.1 };
      onPlayer.player = {
        level: (id: string) => ({ direct: LOUD, main: quiet })[id],
      } as NonNullable<typeof onPlayer.player>;
      expect(result.current()).toEqual(LOUD);
      expect(audio.subscribeMasterMeter).not.toHaveBeenCalled();
    } finally {
      onPlayer.decks = undefined;
      onPlayer.player = undefined;
    }
    const { result } = renderHook(() => useDeskLevel("main", MASTER));
    listeners.get("out")?.(LOUD);
    expect(result.current()).toEqual(LOUD);
  });
});
