import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

import * as errorSdk from "@avoid.quest/error";
import { AppError } from "@avoid.quest/error";
import { toast } from "sonner";

import * as loader from "@/components/radio/radio-mode-loader";
import { playbackSessionsCollection } from "@/lib/collections/playback-sessions";
import type { PlaybackSessionId } from "@/lib/collections/playback-sessions";
import { setPlayerMode, settingsCollection } from "@/lib/collections/settings";

import {
  chooseMode,
  followSavedMode,
  modeWishStore,
  retryMode,
} from "./mode-lifecycle-boot";
import {
  createModeLifecycleRequests,
  modeLifecycleRequests,
} from "./mode-lifecycle-requests";
import { modeTransitionStore } from "./player/current";

async function resetPlaybackSessions() {
  await playbackSessionsCollection.stateWhenReady();
  for (const sessionId of [...playbackSessionsCollection.state.keys()]) {
    playbackSessionsCollection.delete(sessionId);
  }
}

function insertPlaybackSession(id: PlaybackSessionId) {
  playbackSessionsCollection.insert({
    activeChannelId: null,
    channels: [],
    crossfadePosition: 0.5,
    headphoneVolume: 1,
    id,
    masterVolume: 1,
  });
}

const atRest = modeTransitionStore.state;
const noWish = modeWishStore.state;
const singleIsOn = {
  ...atRest,
  currentMode: "single",
  phase: "active",
} as const;
const failure = new TypeError("Failed to fetch dynamically imported module");
const load = spyOn(loader, "preloadRadioMode");
const capture = spyOn(errorSdk, "captureError");
const tell = spyOn(toast, "error");
const dismiss = spyOn(toast, "dismiss");
const start = spyOn(modeLifecycleRequests, "synchronizeMode");
const request = spyOn(modeLifecycleRequests, "requestMode");

beforeEach(async () => {
  await resetPlaybackSessions();
  await settingsCollection.stateWhenReady();
  setPlayerMode("single");
  load.mockResolvedValue(modeLifecycleRequests);
  capture.mockReturnValue(undefined);
  tell.mockReturnValue("the message");
  dismiss.mockReturnValue("");
  start.mockResolvedValue();
  request.mockResolvedValue();
});
afterEach(() => {
  modeTransitionStore.setState(() => atRest);
  modeWishStore.setState(() => noWish);
  settingsCollection.delete("app-settings");
  for (const spy of [load, capture, tell, dismiss, start, request]) {
    spy.mockReset();
  }
});

const pressTryAgain = () => {
  const action = tell.mock.lastCall?.[1]?.action;
  if (!(action && typeof action === "object" && "onClick" in action)) {
    throw new Error("The message has no Try again");
  }
  Reflect.apply(action.onClick, undefined, []);
};
const flush = () => Bun.sleep(0);

test("a mode that can't be loaded as the page opens is told in its place, once for each try", async () => {
  load.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);
  await followSavedMode("dj");
  expect(modeWishStore.state).toMatchObject({
    failure: { tries: 1 },
    isPending: false,
    mode: "dj",
  });
  await followSavedMode("dj");
  expect(load).toHaveBeenCalledTimes(1);
  await retryMode();
  expect(modeWishStore.state.failure).toMatchObject({ tries: 2 });
  expect(tell).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  expect(capture.mock.calls).toEqual(
    Array.from({ length: 2 }, () => [
      failure,
      {
        keepsWords: true,
        operation: "lazy-load",
        surface: "ui",
        tags: { feature: "DJ mode" },
      },
    ])
  );

  await retryMode();
  expect(start.mock.calls).toEqual([["dj"]]);
  expect(modeWishStore.state.failure).toBeNull();
});

test("a choice that can't be loaded is told beside what plays, and Try again is the same choice", async () => {
  modeTransitionStore.setState(() => singleIsOn);
  load.mockRejectedValueOnce(failure);
  await chooseMode("dj");
  expect(tell.mock.lastCall?.[0]).toBe("Couldn't load DJ mode");
  expect(capture).toHaveBeenCalledTimes(1);
  expect(modeWishStore.state.failure).toBeNull();
  expect(request).not.toHaveBeenCalled();

  pressTryAgain();
  expect(dismiss.mock.calls).toEqual([["the message"]]);
  await flush();
  expect(request.mock.calls).toEqual([["dj"]]);
  expect(tell).toHaveBeenCalledTimes(1);
});

test("Try again does nothing where a click on the mode does nothing", async () => {
  modeTransitionStore.setState(() => singleIsOn);
  load.mockRejectedValueOnce(failure);
  await chooseMode("dj");
  const starting = Promise.withResolvers<void>();
  request.mockReturnValueOnce(starting.promise);
  const toNode = chooseMode("node");
  await flush();

  pressTryAgain();
  await flush();
  starting.resolve();
  await toNode;
  expect(request.mock.calls).toEqual([["node"]]);
  expect(tell).toHaveBeenCalledTimes(1);
  expect(capture).toHaveBeenCalledTimes(1);
  expect(modeWishStore.state.mode).toBe("node");
});

test.each(["another tab", "a choice"])(
  "a mode of another tab that loads or fails after %s has moved on is over",
  async (next) => {
    modeTransitionStore.setState(() => singleIsOn);
    for (const end of ["loads", "fails"]) {
      modeWishStore.setState(() => noWish);
      const loading = Promise.withResolvers<typeof modeLifecycleRequests>();
      load.mockReturnValueOnce(loading.promise);
      const toDj = followSavedMode("dj");
      const toNode =
        next === "a choice" ? chooseMode("node") : followSavedMode("node");
      if (end === "loads") {
        loading.resolve(modeLifecycleRequests);
      } else {
        loading.reject(failure);
      }
      await Promise.all([toDj, toNode]);
    }
    expect(start).not.toHaveBeenCalledWith("dj");
    expect(tell).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    expect(next === "a choice" ? request.mock.calls : start.mock.calls).toEqual(
      [["node"], ["node"]]
    );
  }
);

test("a choice made while the page opens wins, and if it fails, the saved mode starts all the same", async () => {
  const loading = Promise.withResolvers<typeof modeLifecycleRequests>();
  load.mockReturnValueOnce(loading.promise);
  const toDj = chooseMode("dj");
  await followSavedMode("single");
  expect(start).not.toHaveBeenCalled();

  loading.reject(failure);
  await toDj;
  expect(start.mock.calls).toEqual([["single"]]);
  expect(tell).toHaveBeenCalledTimes(1);
  expect(dismiss).not.toHaveBeenCalled();
});

test("what was saved and can't be read is no missing file", async () => {
  const unread = new AppError({
    category: "unknown",
    code: "SAVED_SESSIONS",
    safeMessage: "This browser's storage is full",
  });
  load.mockRejectedValue(unread);
  setPlayerMode("node");
  await followSavedMode("node");
  expect(modeWishStore.state.failure?.hint).toBe(
    "This browser's storage is full."
  );
  modeTransitionStore.setState(() => singleIsOn);
  await chooseMode("dj");
  expect(tell.mock.lastCall?.[1]?.description).toBe(
    "This browser's storage is full."
  );
  expect(capture.mock.calls.map(([, context]) => context)).toEqual([
    { operation: "loadMode", surface: "ui", tags: { mode: "node" } },
    { operation: "loadMode", surface: "ui", tags: { mode: "dj" } },
  ]);
});

test("a mode that is there and can't start is tried and reported once, by who started it", async () => {
  insertPlaybackSession("node");
  const broken = new Error("The audio engine could not start");
  const activate = mock(() => Promise.reject(broken));
  const requests = createModeLifecycleRequests({
    getCurrentSettings: () => null,
    manager: {
      activateInitialMode: activate,
      getSnapshot: () => atRest,
      subscribe: () => () => undefined,
      switchTo: mock(() => Promise.resolve()),
      whenSettled: mock(() => Promise.resolve()),
    },
  });
  load.mockResolvedValue(requests);
  await followSavedMode("node");
  modeTransitionStore.setState(() => ({ ...atRest, error: "It can't start" }));
  await followSavedMode("node");

  expect(activate).toHaveBeenCalledTimes(1);
  expect(tell).not.toHaveBeenCalled();
  expect(capture.mock.calls).toEqual([
    [
      broken,
      expect.objectContaining({
        operation: "synchronizeMode",
        surface: "ui",
        tags: { mode: "node" },
      }),
    ],
  ]);
});
