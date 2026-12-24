import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { act, cleanup, renderHook } from "@testing-library/react";

import { installAnimationTestEnvironment } from "@/components/radio/dj/shared/animation-test-utils";
import type { Radio } from "@/lib/audio";
import { flushPlaybackSessionWrites } from "@/lib/collections/node-session-persistence";
import {
  buildSingleSessionFromLegacyState,
  playbackSessionsCollection,
} from "@/lib/collections/playback-sessions";
import { onPlayer } from "@/lib/on-player/current";
import {
  resetAllPlaybackRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";

import { useSingleSession } from "./use-single-session";

const station = (id: string): Radio => ({
  id,
  name: id,
  streamUrl: `https://radio.example/${id}.mp3`,
});
const nothing = mock(async () => undefined);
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
});
afterEach(() => {
  cleanup();
  onPlayer.single = undefined;
  resetAllPlaybackRuntime();
  page.restore();
});

test("on kit's player it shows what this page plays, also once a reset has taken what was saved", () => {
  onPlayer.single = {
    rebindStation: nothing,
    releaseStation: nothing,
  } as unknown as NonNullable<typeof onPlayer.single>;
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
