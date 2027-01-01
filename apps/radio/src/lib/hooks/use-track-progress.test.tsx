import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { act, cleanup, renderHook } from "@testing-library/react";

import { installAnimationTestEnvironment } from "@/components/radio/dj/shared/animation-test-utils";
import { pretendPlays } from "@/lib/player/fake-player";

import { refreshTrackProgress } from "./track-progress-state";
import { useTrackProgress } from "./use-track-progress";

let clock: ReturnType<typeof installAnimationTestEnvironment>;
let deck: ReturnType<typeof pretendPlays>;
const playing = (soundId: string) => {
  deck = pretendPlays(soundId);
  Object.assign(deck.heard, { duration: 100, position: 10 });
};
beforeEach(() => {
  clock = installAnimationTestEnvironment();
});
afterEach(() => {
  cleanup();
  deck.stop();
  clock.restore();
});

test("paused progress schedules no frames and refreshes on seek", () => {
  playing("paused");
  const renders = mock(() => undefined);
  const view = renderHook(() => {
    renders();
    return useTrackProgress("paused", false);
  });
  const baseline = renders.mock.calls.length;
  const drawFrame = () => clock.advance(1000 / 60);
  for (let i = 0; i < 60; i += 1) {
    act(drawFrame);
  }
  expect(clock.frames.size).toBe(0);
  expect(renders.mock.calls.length).toBe(baseline);
  expect(deck.time).toHaveBeenCalledTimes(1);
  deck.heard.position = 40;
  act(() => refreshTrackProgress("paused"));
  expect(view.result.current.position).toBe(40);
  expect(clock.frames.size).toBe(0);
});

test("identical samples do not commit and hidden/source-less transports stop polling", () => {
  playing("playing");
  const renders = mock(() => undefined);
  const initialProps: { soundId: string | null; visible: boolean } = {
    soundId: "playing",
    visible: true,
  };
  const view = renderHook(
    ({ visible, soundId }: typeof initialProps) => {
      renders();
      return useTrackProgress(soundId, true, visible);
    },
    { initialProps }
  );
  const baseline = renders.mock.calls.length;
  const waitQuarter = () => clock.advance(250);
  for (let i = 0; i < 8; i += 1) {
    act(waitQuarter);
  }
  expect(deck.time.mock.calls.length).toBeGreaterThan(1);
  expect(renders.mock.calls.length).toBe(baseline);
  view.rerender({ soundId: "playing", visible: false });
  expect(clock.frames.size).toBe(0);
  view.rerender({ soundId: null, visible: true });
  expect(view.result.current).toEqual({ duration: 0, position: 0 });
  expect(clock.frames.size).toBe(0);
});

test("a paused source refreshes when preparation finishes", () => {
  playing("prepared");
  const view = renderHook(
    ({ ready }) => useTrackProgress("prepared", false, true, ready),
    { initialProps: { ready: false } }
  );
  expect(deck.time).not.toHaveBeenCalled();
  view.rerender({ ready: true });
  expect(deck.time).toHaveBeenCalledTimes(1);
  expect(view.result.current.position).toBe(10);
  expect(clock.frames.size).toBe(0);
});
