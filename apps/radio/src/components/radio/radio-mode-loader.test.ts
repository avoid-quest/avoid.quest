import { expect, jest, spyOn, test } from "bun:test";

import { JSDOM } from "jsdom";

import { offEffect } from "@/lib/audio/effects/effects.fixture";

const scenarios = [
  "single-first",
  "node-first",
  "dj-first",
  "concurrent",
  "readiness-retry",
  "storage-retry",
  "restore",
  "reset-on-boot",
  "legacy-during-model-load",
  "quota-inline-model",
] as const;
const scenario = scenarios.find(
  (name) => name === process.env.AVOID_QUEST_MODE_BOOT_SCENARIO
);

if (scenario) {
  const dom = new JSDOM("", { url: "https://radio.test" });
  for (const [key, value] of Object.entries({
    localStorage: dom.window.localStorage,
    sessionStorage: dom.window.sessionStorage,
    window: dom.window,
  })) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const sessions = await import("@/lib/collections/playback-sessions");
  const settings = await import("@/lib/collections/settings");
  const { preparePlaybackSessions } =
    await import("@/lib/collections/initialize");
  const { initializeCollections } = await import("@/lib/collections");
  const { resetAllSettings } = await import("@/lib/settings");
  const { createLocalNamModelId, saveNamModel, getCachedNamModel } =
    await import("@avoid.quest/media/opendaw");
  const { buildNodeSessionFromTemplate } =
    await import("@/lib/node-graph/template-sessions");
  const { preloadRadioMode } = await import("./radio-mode-loader");
  const loadSingleRadio = () => preloadRadioMode("single");
  const loadNodeRadios = () => preloadRadioMode("node");
  const loadDjPlayer = () => preloadRadioMode("dj");
  const station = {
    id: "selected",
    name: "In-session station",
    streamUrl: "https://radio.test/stream.mp3",
  };

  test(scenario, async () => {
    jest.useFakeTimers();
    await settings.initializeSettings();
    settings.setRestoreStateOnLoad(
      scenario === "restore" ||
        scenario === "legacy-during-model-load" ||
        scenario === "quota-inline-model"
    );
    await sessions.playbackSessionsCollection.stateWhenReady();

    const modelId = createLocalNamModelId();
    await saveNamModel(modelId, '{"model":"live"}');
    const effect = offEffect("NeuralAmp", "live-effect", 0);
    effect.modelId = modelId;
    const seedSingle = sessions.buildSingleSessionFromLegacyState({
      radio: station,
      volume: 0.25,
    });
    seedSingle.channels[0].effects = [effect];
    const seedDj = sessions.buildDjSessionFromLegacyState({
      legacyDecks: [{ id: "deck-a", radio: station, volume: 0.3 }],
    });
    seedDj.channels[0].effects = [effect];
    seedDj.activeChannelId = "deck-a";
    const seedNode = buildNodeSessionFromTemplate("start-from-multiple", {
      saved: [{ ...station, enabled: true, order: 0 }],
    });
    const seeds = [seedSingle, seedNode, seedDj];
    const snapshot = () =>
      [...sessions.playbackSessionsCollection.state.values()].map(
        sessions.parsePlaybackSessionRecord
      );

    const comesBack = async (isRestored: boolean) => {
      await sessions.playbackSessionsCollection.insert(seeds).when("settled");
      await initializeCollections();
      await Promise.all([loadSingleRadio(), loadNodeRadios(), loadDjPlayer()]);
      for (const id of ["single", "dj"] as const) {
        const restored = sessions.getPlaybackSession(id);
        expect(restored?.channels[0].radio).toEqual(
          isRestored ? station : null
        );
        const activeChannel = id === "single" ? "single-a" : "deck-a";
        expect(restored?.activeChannelId).toBe(
          isRestored ? activeChannel : null
        );
        expect(restored?.channels[0].effects).toEqual(
          isRestored ? [effect] : []
        );
      }
      expect(sessions.getPlaybackSession("node")?.graph).toEqual(
        seedNode.graph
      );
      expect(getCachedNamModel(modelId) === null).toBe(!isRestored);
    };

    const staysAsEdited = async (
      first: () => Promise<unknown>,
      second: () => Promise<unknown>,
      third: () => Promise<unknown>
    ) => {
      await first();
      for (const seed of seeds) {
        sessions.updatePlaybackSession(seed.id, (draft) => {
          Object.assign(draft, seed);
        });
      }
      const edited = snapshot();
      await second();
      expect(snapshot()).toEqual(edited);
      await third();
      await initializeCollections();
      expect(snapshot()).toEqual(edited);
      expect(getCachedNamModel(modelId)).not.toBeNull();
      await resetAllSettings();
      expect(
        sessions.getPlaybackSession("single")?.channels[0].radio
      ).toBeNull();
      expect(sessions.getPlaybackSession("dj")?.channels[0].radio).toBeNull();
      expect(
        sessions.getPlaybackSession("single")?.channels[0].effects
      ).toEqual([]);
      expect(getCachedNamModel(modelId)).toBeNull();
    };

    const boots: Record<(typeof scenarios)[number], () => Promise<void>> = {
      concurrent: async () => {
        const ready = sessions.playbackSessionsCollection.stateWhenReady();
        const gate = Promise.withResolvers<void>();
        const read = spyOn(
          sessions.playbackSessionsCollection,
          "stateWhenReady"
        ).mockImplementation(async () => {
          await gate.promise;
          return ready;
        });
        try {
          let resolved = false;
          const pending = Promise.all([
            loadSingleRadio(),
            loadNodeRadios(),
            loadDjPlayer(),
          ]).then(() => {
            resolved = true;
          });
          expect(preparePlaybackSessions()).toBe(preparePlaybackSessions());
          await jest.advanceTimersByTimeAsync(0);
          expect(resolved).toBe(false);
          expect(read).toHaveBeenCalledTimes(1);
          gate.resolve();
          await pending;
          expect(sessions.playbackSessionsCollection.state.size).toBe(3);
          expect(read).toHaveBeenCalledTimes(1);
        } finally {
          gate.resolve();
          read.mockRestore();
        }
      },
      "dj-first": () =>
        staysAsEdited(loadDjPlayer, loadSingleRadio, loadNodeRadios),
      "legacy-during-model-load": async () => {
        if (effect.type !== "NeuralAmp") {
          throw new Error("Expected neural amp config");
        }
        effect.modelData = '{"model":"inline"}';
        await sessions.playbackSessionsCollection.insert(seeds).when("settled");
        const store = await import("@avoid.quest/media/opendaw");
        const { writeLegacyRecord, LEGACY_MULTIPLE_SESSION_ID } =
          await import("@/lib/collections/migrations/legacy-records");
        const started = Promise.withResolvers<void>();
        const gate = Promise.withResolvers<void>();
        const save = spyOn(store, "saveNamModel").mockImplementation(
          async () => {
            started.resolve();
            await gate.promise;
          }
        );
        const pending = preparePlaybackSessions();
        try {
          await started.promise;
          await writeLegacyRecord(sessions.playbackSessionsCollection, {
            ...seedNode,
            id: "multiple",
          });
          dom.window.dispatchEvent(
            new dom.window.StorageEvent("storage", {
              key: sessions.PLAYBACK_SESSIONS_STORAGE_KEY,
              storageArea: localStorage,
            })
          );
          await jest.advanceTimersByTimeAsync(0);
          expect(
            sessions.playbackSessionsCollection.state.has(
              LEGACY_MULTIPLE_SESSION_ID
            )
          ).toBe(false);
        } finally {
          gate.resolve();
          await pending;
          save.mockRestore();
        }
      },
      "node-first": () =>
        staysAsEdited(loadNodeRadios, loadDjPlayer, loadSingleRadio),
      "quota-inline-model": async () => {
        if (effect.type !== "NeuralAmp") {
          throw new Error("Expected neural amp config");
        }
        effect.modelData = JSON.stringify({ model: "x".repeat(10_000) });
        await sessions.playbackSessionsCollection
          .insert(seedSingle)
          .when("settled");
        const stored = localStorage.getItem(
          sessions.PLAYBACK_SESSIONS_STORAGE_KEY
        );
        if (!stored) {
          throw new Error("Missing seeded session");
        }
        const quota = stored.length + 64;
        const setItem = localStorage.setItem.bind(localStorage);
        const write = spyOn(
          dom.window.Storage.prototype,
          "setItem"
        ).mockImplementation((key, value) => {
          if (
            key === sessions.PLAYBACK_SESSIONS_STORAGE_KEY &&
            value.length > quota
          ) {
            throw new Error("storage quota exceeded");
          }
          setItem(key, value);
        });
        try {
          await loadSingleRadio();
          expect(sessions.playbackSessionsCollection.state.size).toBe(3);
          expect(
            sessions.getPlaybackSession("single")?.channels[0].effects[0]
          ).toMatchObject({
            modelData: null,
            modelId,
          });
          expect(getCachedNamModel(modelId)).toBe(effect.modelData);
        } finally {
          write.mockRestore();
        }
      },
      "readiness-retry": async () => {
        const read = spyOn(
          sessions.playbackSessionsCollection,
          "stateWhenReady"
        ).mockRejectedValueOnce(new Error("read failed"));
        await expect(
          Promise.all([loadSingleRadio(), loadDjPlayer()])
        ).rejects.toMatchObject({
          cause: new Error("read failed"),
          safeMessage: "What was saved in this browser couldn't be read",
        });
        read.mockRestore();
        expect(sessions.playbackSessionsCollection.state.size).toBe(0);
        await Promise.all([
          loadSingleRadio(),
          loadNodeRadios(),
          loadDjPlayer(),
        ]);
        expect(sessions.playbackSessionsCollection.state.size).toBe(3);
      },
      "reset-on-boot": () => comesBack(false),
      restore: () => comesBack(true),
      "single-first": () =>
        staysAsEdited(loadSingleRadio, loadNodeRadios, loadDjPlayer),
      "storage-retry": async () => {
        await sessions.playbackSessionsCollection.insert(seeds).when("settled");
        const before = snapshot();
        const stored = localStorage.getItem(
          sessions.PLAYBACK_SESSIONS_STORAGE_KEY
        );
        const setItem = localStorage.setItem.bind(localStorage);
        const log = spyOn(console, "error").mockImplementation(() => undefined);
        const write = spyOn(
          dom.window.Storage.prototype,
          "setItem"
        ).mockImplementation((key, value) => {
          if (key === sessions.PLAYBACK_SESSIONS_STORAGE_KEY) {
            throw new Error("storage full");
          }
          setItem(key, value);
        });
        try {
          await expect(
            Promise.all([loadSingleRadio(), loadDjPlayer()])
          ).rejects.toMatchObject({
            cause: expect.objectContaining({
              message: expect.stringContaining("storage full"),
            }),
          });
          expect(snapshot()).toEqual(before);
          expect(
            localStorage.getItem(sessions.PLAYBACK_SESSIONS_STORAGE_KEY)
          ).toBe(stored);
          expect(getCachedNamModel(modelId)).not.toBeNull();
        } finally {
          write.mockRestore();
          log.mockRestore();
        }
        await Promise.all([
          loadSingleRadio(),
          loadDjPlayer(),
          loadNodeRadios(),
        ]);
        expect(
          sessions.getPlaybackSession("single")?.channels[0].radio
        ).toBeNull();
        expect(sessions.getPlaybackSession("dj")?.channels[0].radio).toBeNull();
      },
    };
    await boots[scenario]();
  });
} else {
  test.each(scenarios)("mode boot: %s", async (pageScenario) => {
    const child = Bun.spawn([process.execPath, "test", import.meta.path], {
      env: { ...process.env, AVOID_QUEST_MODE_BOOT_SCENARIO: pageScenario },
      stderr: "pipe",
      stdout: "pipe",
      timeout: 5000,
    });
    const [stderr, exitCode] = await Promise.all([
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect({ errors: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
      errors: "",
      exitCode: 0,
    });
  });
}
