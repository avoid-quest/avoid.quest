import { describe, expect, mock, spyOn, test } from "bun:test";

import type { SyncChanges } from "@/lib/collections";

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
    const initialize = mock(async () => sampleChanges);

    await expect(loadRootSyncChanges(initialize)).resolves.toEqual(
      sampleChanges
    );
  });

  test("normalizes missing changes to null", async () => {
    const initialize = mock(async () => null);

    await expect(loadRootSyncChanges(initialize)).resolves.toBeNull();
  });
});

describe("initializeRootCollections", () => {
  test("waits for the mode's screen at home, and nowhere else", async () => {
    let arrive = () => undefined as void;
    const loadScreen = mock(
      () =>
        new Promise<void>((resolve) => {
          arrive = resolve;
        })
    );
    await initializeRootCollections(false, loadScreen);
    expect(loadScreen).toHaveBeenCalledTimes(1);

    let isDone = false;
    const home = initializeRootCollections(true, loadScreen).then(() => {
      isDone = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(loadScreen).toHaveBeenCalledTimes(2);
    expect(isDone).toBe(false);
    arrive();
    await home;
  });

  test("goes on without a screen that doesn't load", async () => {
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await initializeRootCollections(true, () =>
        Promise.reject(new Error("offline"))
      );
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });
});

describe("applyRootSyncChanges", () => {
  test("delegates to radio sync application", () => {
    const applyChanges = mock((_changes: SyncChanges) => undefined);

    applyRootSyncChanges(sampleChanges, applyChanges);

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
