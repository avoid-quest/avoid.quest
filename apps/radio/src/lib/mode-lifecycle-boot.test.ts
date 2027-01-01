import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

import * as errorSdk from "@avoid.quest/error";
import { toast } from "sonner";

import * as loader from "@/components/radio/radio-mode-loader";
import { playbackSessionsCollection } from "@/lib/collections/playback-sessions";
import type { PlaybackSessionId } from "@/lib/collections/playback-sessions";

import { followSavedMode, startMode } from "./mode-lifecycle-boot";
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
const screen = () => null;
const load = spyOn(loader, "preloadRadioMode");
const capture = spyOn(errorSdk, "captureError");
const tell = spyOn(toast, "error");
const start = spyOn(modeLifecycleRequests, "synchronizeMode");

beforeEach(async () => {
  await resetPlaybackSessions();
  load.mockResolvedValue({ default: screen, requests: modeLifecycleRequests });
  capture.mockReturnValue(undefined);
  tell.mockReturnValue("");
  start.mockResolvedValue();
});
afterEach(() => {
  modeTransitionStore.setState(() => atRest);
  for (const spy of [load, capture, tell, start]) {
    spy.mockReset();
  }
});

test("a mode that can't be loaded is told once, doesn't start, and starts on Try again", async () => {
  const failure = new TypeError("Failed to fetch dynamically imported module");
  load.mockRejectedValueOnce(failure);
  await startMode("dj");

  expect(start).not.toHaveBeenCalled();
  expect(capture.mock.calls).toEqual([
    [
      failure,
      {
        keepsWords: true,
        operation: "lazy-load",
        surface: "ui",
        tags: { feature: "DJ mode" },
      },
    ],
  ]);
  expect(tell).toHaveBeenCalledTimes(1);
  expect(tell.mock.calls[0]?.[0]).toBe("Couldn't load DJ mode");

  const action = tell.mock.calls[0]?.[1]?.action;
  if (!(action && typeof action === "object" && "onClick" in action)) {
    throw new Error("The message has no Try again");
  }
  Reflect.apply(action.onClick, undefined, []);
  await Promise.resolve();
  await Promise.resolve();
  expect(start.mock.calls).toEqual([["dj"]]);
  expect(capture).toHaveBeenCalledTimes(1);
});

test("a mode that is there and can't start is reported by who started it, and isn't thrown", async () => {
  insertPlaybackSession("node");
  const failure = new Error("The audio engine could not start");
  const requests = createModeLifecycleRequests({
    getCurrentSettings: () => null,
    manager: {
      activateInitialMode: () => Promise.reject(failure),
      getSnapshot: () => atRest,
      subscribe: () => () => undefined,
      switchTo: mock(() => Promise.resolve()),
      whenSettled: mock(() => Promise.resolve()),
    },
  });
  load.mockResolvedValue({ default: screen, requests });
  await startMode("node");

  expect(tell).not.toHaveBeenCalled();
  expect(capture).toHaveBeenCalledTimes(1);
  expect(capture).toHaveBeenCalledWith(
    failure,
    expect.objectContaining({
      operation: "synchronizeMode",
      surface: "ui",
      tags: { mode: "node" },
    })
  );
});

test("a mode that didn't start before its screen was there starts with the screen", async () => {
  start.mockRejectedValueOnce(new Error("offline"));
  await startMode("node");
  await startMode("node");
  expect(start.mock.calls).toEqual([["node"], ["node"]]);
});

test("the saved mode is followed once a mode has started or failed to, and before that its screen starts it", async () => {
  await followSavedMode("node");
  expect(load).not.toHaveBeenCalled();

  modeTransitionStore.setState(() => ({
    ...atRest,
    currentMode: "single",
    phase: "active",
  }));
  await followSavedMode("node");
  modeTransitionStore.setState(() => ({ ...atRest, error: "It can't start" }));
  await followSavedMode("dj");
  expect(start.mock.calls).toEqual([["node"], ["dj"]]);
});
