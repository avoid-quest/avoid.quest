import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";

import { act, cleanup, renderHook } from "@testing-library/react";

import { installAnimationTestEnvironment } from "@/components/radio/dj/shared/animation-test-utils";
import type { Radio } from "@/lib/audio";
import {
  buildSingleSessionFromLegacyState,
  playbackSessionsCollection,
} from "@/lib/collections/playback-sessions";
import { flushPlaybackSessionWrites } from "@/lib/collections/session-writes";
import { modes } from "@/lib/player/current";
import {
  resetAllPlaybackRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";
import { standIn } from "@/lib/test-values";

import { useSingleSession } from "./use-single-session";

const station = (id: string): Radio => ({
  id,
  name: id,
  streamUrl: `https://radio.example/${id}.mp3`,
});
const nothing = mock(() => Promise.resolve());
/** Other tests share this page, and Single puts itself there only once. */
const { single: singleOfThePage } = modes;
let page: ReturnType<typeof installAnimationTestEnvironment>;

beforeEach(async () => {
  page = installAnimationTestEnvironment();
  flushPlaybackSessionWrites();
  resetAllPlaybackRuntime();
  await playbackSessionsCollection.stateWhenReady();
  for (const id of playbackSessionsCollection.state.keys()) {
    playbackSessionsCollection.delete(id);
  }
  // What another tab has saved.
  playbackSessionsCollection.insert(
    buildSingleSessionFromLegacyState({ radio: station("theirs"), volume: 0.2 })
  );
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  modes.single = singleOfThePage;
  resetAllPlaybackRuntime();
  page.restore();
});

test("tells the player of the station only after the screen has been drawn", async () => {
  const rebindStation = mock(() => Promise.resolve());
  modes.single = standIn<NonNullable<typeof modes.single>>({
    rebindStation,
    releaseStation: rebindStation,
  });
  const gone = renderHook(useSingleSession);
  gone.unmount();
  renderHook(useSingleSession);
  expect(rebindStation).not.toHaveBeenCalled();
  await act(() => jest.advanceTimersByTimeAsync(5));
  expect(rebindStation).toHaveBeenCalledTimes(1);
});

test("shows what this page plays, also once a reset has taken what was saved", () => {
  modes.single = standIn<NonNullable<typeof modes.single>>({
    rebindStation: nothing,
    releaseStation: nothing,
  });
  const { result } = renderHook(useSingleSession);
  expect(result.current).toMatchObject({ currentRadio: { id: "theirs" } });
  const ours = { currentRadio: { id: "ours" }, isPlaying: true, volume: 0.7 };
  act(() => {
    setPlaybackChannelRuntime("single-a", () => ({
      here: { muted: false, radio: station("ours"), volume: 0.7 },
      isPlaying: true,
    }));
  });
  expect(result.current).toMatchObject(ours);
  act(() => {
    playbackSessionsCollection.delete("single");
  });
  expect(result.current).toMatchObject(ours);
});
