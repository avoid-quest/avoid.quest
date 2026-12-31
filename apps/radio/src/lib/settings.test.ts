import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import {
  createDefaultChannel,
  getPlaybackSession,
  playbackSessionsCollection,
  radiosCollection,
  sessionRadiosCollection,
  settingsCollection,
} from "./collections";
import type { PlaybackSessionId } from "./collections";
import {
  LEGACY_MULTIPLE_SESSION_ID,
  writeLegacyRecord,
} from "./collections/migrations/legacy-records";
import { stopLegacyMultipleListeners } from "./collections/playback-sessions";
import { resetAllSettings } from "./settings";

async function clearCollections() {
  await Promise.all([
    playbackSessionsCollection.stateWhenReady(),
    radiosCollection.stateWhenReady(),
    sessionRadiosCollection.stateWhenReady(),
    settingsCollection.stateWhenReady(),
  ]);
  for (const key of [...playbackSessionsCollection.state.keys()]) {
    playbackSessionsCollection.delete(key);
  }
  for (const key of [...radiosCollection.state.keys()]) {
    radiosCollection.delete(key);
  }
  for (const key of [...sessionRadiosCollection.state.keys()]) {
    sessionRadiosCollection.delete(key);
  }
  for (const key of [...settingsCollection.state.keys()]) {
    settingsCollection.delete(key);
  }
}

function insertStaleSession(id: PlaybackSessionId) {
  playbackSessionsCollection.insert({
    activeChannelId: null,
    channels: [
      {
        ...createDefaultChannel(`${id}:stale`, "node", 0),
        radio: {
          id: "stale",
          name: "Stale FM",
          streamUrl: "https://radio.example/stale.mp3",
        },
      },
    ],
    crossfadePosition: 0.5,
    headphoneVolume: 1,
    id,
    masterVolume: 0.2,
  });
}

beforeEach(async () => {
  await clearCollections();
  jest.useFakeTimers();
});
afterEach(async () => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  stopLegacyMultipleListeners();
  await clearCollections();
});

describe("resetAllSettings", () => {
  test("deletes the single, node, dj and multiple sessions", async () => {
    settingsCollection.insert({
      id: "app-settings",
      player: { mode: "node", restoreStateOnLoad: true },
    });
    for (const id of ["single", "node", "dj"] as const) {
      insertStaleSession(id);
    }
    // A Multiple record as the release before Node left it.
    await writeLegacyRecord(playbackSessionsCollection, {
      activeChannelId: null,
      channels: [],
      id: "multiple",
      masterVolume: 0.2,
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(
      playbackSessionsCollection.state.has(LEGACY_MULTIPLE_SESSION_ID)
    ).toBe(true);

    await resetAllSettings();

    // Multiple is not rebuilt: Node replaced it.
    expect(
      playbackSessionsCollection.state.has(LEGACY_MULTIPLE_SESSION_ID)
    ).toBe(false);
    // The rest are rebuilt from defaults, not kept.
    for (const id of ["single", "node", "dj"] as const) {
      const session = getPlaybackSession(id);
      expect(session?.masterVolume).toBe(1);
      // By this a tab knows that what it kept of the last one is void.
      expect(session?.startedAt).toBeNumber();
      expect(
        session?.channels.some((channel) => channel.id === `${id}:stale`)
      ).toBe(false);
    }
  });

  test("removes the copies of damaged stations, settings and sessions", async () => {
    const stored = new Map(
      [
        "radio-app-playback-sessions:corrupt",
        "radio-app-radios:corrupt",
        "radio-app-radios:corrupt:2",
        "radio-app-settings:corrupt",
        // Found songs aren't reset.
        "radio-found-songs:corrupt",
      ].map((key) => [key, "{damaged"])
    );
    const original = Object.getOwnPropertyDescriptor(
      globalThis,
      "localStorage"
    );
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => stored.get(key) ?? null,
        removeItem: (key: string) => stored.delete(key),
        setItem: () => undefined,
      },
    });
    try {
      await resetAllSettings();
    } finally {
      if (original) {
        Object.defineProperty(globalThis, "localStorage", original);
      } else {
        Reflect.deleteProperty(globalThis, "localStorage");
      }
    }
    expect([...stored.keys()]).toEqual(["radio-found-songs:corrupt"]);
  });
});
