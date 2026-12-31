import { beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

// biome-ignore lint/performance/noNamespaceImport: spy on captureError without replacing the module graph
import * as errorSdk from "@avoid.quest/error";

import { playbackSessionsCollection } from "@/lib/collections/playback-sessions";
import type { PlaybackSessionId } from "@/lib/collections/playback-sessions";

import {
  runModeLifecycleSynchronization,
  startMode,
} from "./mode-lifecycle-boot";
import {
  createModeLifecycleRequests,
  modeLifecycleRequests,
} from "./mode-lifecycle-requests";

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

beforeEach(async () => {
  await resetPlaybackSessions();
});

describe("runModeLifecycleSynchronization", () => {
  test("tags mode when the lifecycle module fails to load", async () => {
    const capture = spyOn(errorSdk, "captureError").mockReturnValue(undefined);
    const rejection = new Error("synthetic-lifecycle-import-rejection");
    try {
      await expect(
        runModeLifecycleSynchronization("dj", () => Promise.reject(rejection))
      ).rejects.toBe(rejection);
      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith(
        rejection,
        expect.objectContaining({
          operation: "loadModeLifecycle",
          surface: "ui",
          tags: { mode: "dj" },
        })
      );
    } finally {
      capture.mockRestore();
    }
  });

  test("lets synchronizeMode own reporting for a synthetic activation rejection", async () => {
    insertPlaybackSession("node");
    const failure = new Error("Synthetic synchronizeMode activation failure");
    const capture = spyOn(errorSdk, "captureError").mockReturnValue(undefined);
    const requests = createModeLifecycleRequests({
      getCurrentSettings: () => null,
      manager: {
        activateInitialMode: () => Promise.reject(failure),
        getSnapshot: () => ({
          currentMode: null,
          error: null,
          phase: "inactive",
          requestedMode: null,
        }),
        subscribe: () => () => undefined,
        switchTo: mock(() => Promise.resolve()),
        whenSettled: mock(() => Promise.resolve()),
      },
    });

    try {
      await expect(
        runModeLifecycleSynchronization("node", () => Promise.resolve(requests))
      ).rejects.toBe(failure);
      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith(
        failure,
        expect.objectContaining({
          operation: "synchronizeMode",
          surface: "ui",
          tags: { mode: "node" },
        })
      );
      expect(capture.mock.calls[0]?.[1]?.operation).not.toBe(
        "loadModeLifecycle"
      );
    } finally {
      capture.mockRestore();
    }
  });
});

test("a mode that didn't start before its screen was there starts with the screen, and a failure is told, not thrown", async () => {
  const log = spyOn(console, "error").mockImplementation(() => undefined);
  const start = spyOn(
    modeLifecycleRequests,
    "synchronizeMode"
  ).mockResolvedValue(undefined);
  try {
    start.mockRejectedValueOnce(new Error("offline"));
    // The page's loader and then its screen.
    await startMode("node");
    await startMode("node");
    expect(start.mock.calls).toEqual([["node"], ["node"]]);
    expect(log).toHaveBeenCalledTimes(1);
  } finally {
    start.mockRestore();
    log.mockRestore();
  }
});
