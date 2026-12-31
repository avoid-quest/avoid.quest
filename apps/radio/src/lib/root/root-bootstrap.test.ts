import { afterEach, describe, expect, jest, mock, spyOn, test } from "bun:test";

import type { SyncChanges } from "@/lib/collections";
import {
  getSettings,
  setPlayerMode,
  settingsCollection,
} from "@/lib/collections/settings";

import {
  applyRootSyncChanges,
  createRootQueryClient,
  initializeRootCollections,
  loadRootSyncChanges,
  reportRootBootstrapError,
} from "./root-bootstrap";

const sampleChanges: SyncChanges = {
  additions: [
    {
      enabled: true,
      isSystem: false,
      name: "New Radio",
      order: 1,
      streamUrl: "https://radio.example/live.mp3",
    },
  ],
  deletions: [],
  updates: [],
};

describe("createRootQueryClient", () => {
  test("creates the expected cache defaults", () => {
    const client = createRootQueryClient();

    const queryDefaults = client.getDefaultOptions().queries;
    expect(queryDefaults?.staleTime).toBe(60_000);
    expect(queryDefaults?.gcTime).toBe(300_000);
  });
});

describe("loadRootSyncChanges", () => {
  test("returns sync changes from collection initialization", async () => {
    const initialize = mock(() => Promise.resolve(sampleChanges));

    await expect(loadRootSyncChanges(initialize)).resolves.toEqual(
      sampleChanges
    );
  });

  test("normalizes missing changes to null", async () => {
    const initialize = mock(() => Promise.resolve(null));

    await expect(loadRootSyncChanges(initialize)).resolves.toBeNull();
  });
});

describe("initializeRootCollections", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test("waits for the mode's screen at home, and nowhere else", async () => {
    let arrive = () => undefined as void;
    const loadScreen = mock(
      () =>
        new Promise<void>((resolve) => {
          arrive = resolve;
        })
    );
    // Another test may have left a mode in the settings whose session is gone.
    const start = () => Promise.resolve();
    await initializeRootCollections(false, loadScreen, start);
    expect(loadScreen).toHaveBeenCalledTimes(1);

    jest.useFakeTimers();
    let isDone = false;
    const home = initializeRootCollections(true, loadScreen, start).then(() => {
      isDone = true;
    });
    await jest.advanceTimersByTimeAsync(20);
    expect(loadScreen).toHaveBeenCalledTimes(2);
    expect(isDone).toBe(false);
    arrive();
    await jest.advanceTimersByTimeAsync(0);
    await home;
    expect(isDone).toBe(true);
  });

  test("DJ starts before it is drawn, once its screen is there, and Single only after", async () => {
    await settingsCollection.stateWhenReady();
    const before = getSettings()?.player.mode ?? "single";
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    const start = mock((_mode: string) => Promise.resolve());
    const there = () => Promise.resolve();
    try {
      setPlayerMode("dj");
      await initializeRootCollections(true, there, start);
      expect(start.mock.calls).toEqual([["dj"]]);
      // Without the screen its session may be missing, too, and it would wait for that forever.
      await initializeRootCollections(
        true,
        () => Promise.reject(new Error("offline")),
        start
      );
      await initializeRootCollections(false, there, start);
      setPlayerMode("single");
      await initializeRootCollections(true, there, start);
      expect(start).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      setPlayerMode(before);
      log.mockRestore();
    }
  });
});

describe("applyRootSyncChanges", () => {
  test("delegates to radio sync application", async () => {
    const applyChanges = mock((_changes: SyncChanges) => undefined);

    await applyRootSyncChanges(sampleChanges, applyChanges);

    expect(applyChanges).toHaveBeenCalledWith(sampleChanges);
  });
});

describe("reportRootBootstrapError", () => {
  test("logs the bootstrap failure with the shared prefix", () => {
    const log = mock((_message: string, _error: unknown) => undefined);
    const error = new Error("boot failed");

    reportRootBootstrapError(error, log);

    expect(log).toHaveBeenCalledWith(
      "[radio] Failed to initialize collections:",
      error
    );
  });
});
