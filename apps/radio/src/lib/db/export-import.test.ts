import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  spyOn,
  test,
} from "bun:test";

import * as errorSdk from "@avoid.quest/error";
import { openSentry } from "@avoid.quest/error/sent-events";
import {
  createLocalNamModelId,
  deleteNamModel,
  getCachedNamModel,
  getNamModel,
  saveNamModel,
} from "@avoid.quest/media/opendaw";
import LZString from "lz-string";
import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import {
  createDefaultChannel,
  getPlaybackSession,
  getSettings,
  playbackSessionsCollection,
  radiosCollection,
  sessionRadiosCollection,
  settingsCollection,
} from "@/lib/collections";
import type { PlaybackSessionId } from "@/lib/collections";
import {
  foundSongsCollection,
  getFoundSongs,
} from "@/lib/collections/found-songs";
import {
  LEGACY_MULTIPLE_SESSION_ID,
  writeLegacyRecord,
} from "@/lib/collections/migrations/legacy-records";
import { modeLifecycleRequests } from "@/lib/mode-lifecycle-requests";
import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";
import {
  commitNodeGraph,
  loadNodeGraph,
  loadNodeGraphMigration,
  nodeStore,
  undoNodeGraph,
} from "@/lib/node-graph/node-store";
import {
  migrateNodeGraph,
  NODE_GRAPH_VERSION,
  nodeGraphSchema,
} from "@/lib/node-graph/schema";
import type { NodeGraph, NodeGraphInput } from "@/lib/node-graph/schema";
import { buildNodeSessionFromGraph } from "@/lib/node-graph/template-sessions";
import { buildNodeGraphFromTemplate } from "@/lib/node-graph/templates";
import { modes } from "@/lib/player/current";
import { openFake } from "@/lib/player/fake-player";
import { instanceOf, present, recordOf } from "@/lib/test-values";
import type { DatabaseExport } from "@/lib/types";

import {
  backupText,
  createDatabaseExport,
  importFromUrl,
  mergeImportedData,
  parseImportData,
  previewImportChanges,
  replaceImportedData,
  validateImportData,
} from "./export-import";

const SETTINGS_ID = "app-settings";

async function resetCollections() {
  await Promise.all([
    foundSongsCollection.stateWhenReady(),
    playbackSessionsCollection.stateWhenReady(),
    radiosCollection.stateWhenReady(),
    sessionRadiosCollection.stateWhenReady(),
    settingsCollection.stateWhenReady(),
  ]);
  for (const collection of [
    foundSongsCollection,
    playbackSessionsCollection,
    radiosCollection,
    sessionRadiosCollection,
    settingsCollection,
  ] as const) {
    for (const key of [...collection.state.keys()]) {
      collection.delete(key as never);
    }
  }
  loadNodeGraph(null);
}

beforeEach(async () => {
  await resetCollections();
  jest.useFakeTimers();
});

afterEach(async () => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  await resetCollections();
});

const position = { x: 0, y: 0 };
const INVALID_PATCH = /Invalid patch/u;
const NEEDS_LOOP = /That would feed the sound back into itself/u;
const NEWER_VERSION = /newer version/u;
/** The version of a patch from a later release. */
const NEWER = NODE_GRAPH_VERSION + 1;

function stationRadio(id: string): Radio {
  return {
    id,
    name: id.toUpperCase(),
    streamUrl: `https://radio.example/${id}.mp3`,
  };
}

function saveRadio(station: Radio, order = 0) {
  radiosCollection.insert({
    ...station,
    enabled: true,
    id: String(station.id),
    order,
  });
}

type NodeInput = NodeGraphInput["nodes"][number];

function stationInput(id: string): NodeInput {
  return {
    data: { radio: stationRadio(id) },
    id: `src-${id}`,
    position,
    type: "station",
  };
}

const speakersInput: NodeInput = {
  data: { muted: false },
  id: "speakers",
  position,
  type: "speakers",
};

function cable(
  source: string,
  target: string,
  { id = `${source}->${target}`, targetHandle = "in:audio:main" } = {}
) {
  return {
    id,
    source,
    sourceHandle: "out:audio:main",
    target,
    targetHandle,
  };
}

/** A backup as a file holds it, with fields the app types do not allow. */
function rawBackup(fields: Record<string, unknown>): DatabaseExport {
  return {
    exportDate: "2026-09-30T00:00:00.000Z",
    radios: [],
    settings: { player: { mode: "single" } },
    version: 3,
    ...fields,
  };
}

/** Reports `mode` as the one the mode lifecycle runs. */
function playingMode(mode: PlaybackSessionId) {
  return spyOn(modeLifecycleRequests, "getTransitionSnapshot").mockReturnValue({
    currentMode: mode,
    error: null,
    phase: "active",
    requestedMode: null,
  });
}

/** A saved station, Node mode, and a stored Start from Multiple patch. */
function seedLocalPatch(): NodeGraph {
  saveRadio(stationRadio("kexp"));
  settingsCollection.insert({
    id: SETTINGS_ID,
    player: { mode: "single", restoreStateOnLoad: true },
  });
  const graph = buildNodeGraphFromTemplate("start-from-multiple", {
    saved: [...radiosCollection.state.values()],
  });
  playbackSessionsCollection.insert(buildNodeSessionFromGraph(graph));
  return graph;
}

describe("validateImportData", () => {
  test.each([
    ["a null station", { radios: [null] }],
    [
      "an invalid stream URL",
      { radios: [{ ...stationRadio("bad"), streamUrl: null }] },
    ],
    [
      "an invalid stream format",
      { radios: [{ ...stationRadio("bad"), streamFormat: "mp4" }] },
    ],
    [
      "invalid platform metadata",
      {
        radios: [
          { ...stationRadio("bad"), platformMetadata: { platform: "youtube" } },
        ],
      },
    ],
    [
      "invalid metadata config",
      {
        radios: [
          {
            ...stationRadio("bad"),
            metadataConfig: { kind: "airtime-live-info", urls: null },
          },
        ],
      },
    ],
    [
      "invalid station preferences",
      { radios: [{ ...stationRadio("bad"), enabled: "yes", order: "first" }] },
    ],
    [
      "an invalid restore preference",
      { settings: { player: { restoreStateOnLoad: "yes" } } },
    ],
    ["an invalid player object", { settings: { player: [] } }],
    ["an invalid settings object", { settings: [] }],
  ])("refuses %s before preview", (_label, fields) => {
    expect(() => validateImportData(rawBackup(fields))).toThrow();
  });

  test("accepts version 1 exports and drops legacy player fields", () => {
    const imported = validateImportData({
      exportDate: "2026-04-16T00:00:00.000Z",
      radios: [],
      settings: {
        player: {
          mode: "single",
          playerType: "custom",
          restoreStateOnLoad: false,
          single: { transitionDuration: 3456 },
        },
      },
      version: 1,
    });

    expect(imported.version).toBe(1);
    expect(imported.settings.player).toEqual({
      mode: "single",
      restoreStateOnLoad: false,
    });
    expect("playerType" in imported.settings.player).toBe(false);
    expect("single" in imported.settings.player).toBe(false);
  });

  test("accepts version 3 backups and refuses newer ones", () => {
    expect(validateImportData({ ...rawBackup({}), version: 3 }).version).toBe(
      3
    );
    expect(() => validateImportData({ ...rawBackup({}), version: 4 })).toThrow(
      NEWER_VERSION
    );
  });

  test.each([
    ["multiple", "node"],
    ["party", "single"],
  ])("normalises the legacy or unknown mode %s to %s", (mode, expected) => {
    const imported = validateImportData(
      rawBackup({ settings: { player: { mode } } })
    );

    expect(imported.settings.player.mode).toBe(expected as "node" | "single");
  });

  test("preserves omitted restoreStateOnLoad so merge imports can keep local value", () => {
    const imported = validateImportData({
      exportDate: "2026-04-16T00:00:00.000Z",
      radios: [],
      settings: {
        player: {
          mode: "dj",
        },
      },
      version: 1,
    });

    expect(imported.settings.player).toEqual({
      mode: "dj",
      restoreStateOnLoad: undefined,
    });
  });

  test("preserves omitted mode so merge imports can keep local value", () => {
    const imported = validateImportData({
      exportDate: "2026-04-16T00:00:00.000Z",
      radios: [],
      settings: {
        player: {
          restoreStateOnLoad: false,
        },
      },
      version: 1,
    });

    expect(imported.settings.player.mode).toBeUndefined();
    expect(imported.settings.player.restoreStateOnLoad).toBe(false);
  });
});

describe("failed imports", () => {
  // TanStack's $synced/$origin bookkeeping can settle during a rollback;
  // compare the saved document fields, which are the user's data.
  function recordData(record: object | undefined) {
    return record
      ? Object.fromEntries(
          Object.entries(record).filter(([key]) => !key.startsWith("$"))
        )
      : undefined;
  }

  const importers = [
    ["merge", mergeImportedData],
    ["replace", replaceImportedData],
  ] as const;

  async function seedAuthoredPatch() {
    const local = seedLocalPatch();
    const modelId = createLocalNamModelId();
    await saveNamModel(modelId, '{"saved":true}');
    const effect = createNodeEffectConfig("NeuralAmp", "amp");
    effect.modelId = modelId;
    local.nodes.push({
      data: { effect },
      id: "amp",
      position,
      type: "NeuralAmp",
    });
    playbackSessionsCollection.update("node", (draft) => {
      draft.graph = local;
      draft.masterVolume = 0.2;
    });
    loadNodeGraph(local);
    commitNodeGraph(
      (graph) => ({ ...graph, viewport: { x: 12, y: 24, zoom: 1 } }),
      nodeStore,
      "snapshot"
    );
    await Promise.resolve();
    await Promise.resolve();
    return modelId;
  }

  test.each(importers)(
    "%s rejects invalid stations and settings without changing state or collecting models",
    async (_label, apply) => {
      const modelId = await seedAuthoredPatch();
      const library = [...radiosCollection.state.values()].map(recordData);
      const settings = recordData(getSettings());
      const session = recordData(getPlaybackSession("node"));
      const editor = nodeStore.state;
      const errors = spyOn(console, "error").mockImplementation(
        () => undefined
      );
      try {
        for (const fields of [
          { radios: [{ ...stationRadio("bad"), streamUrl: null }] },
          { settings: { player: { mode: "dj", restoreStateOnLoad: "yes" } } },
        ]) {
          const backup = rawBackup({
            radios: [
              {
                ...stationRadio("kexp"),
                streamUrl: "https://radio.example/changed",
              },
              stationRadio("new"),
            ],
            sessions: { node: { graph: buildNodeGraphFromTemplate("blank") } },
            settings: { player: { mode: "dj", restoreStateOnLoad: false } },
            ...fields,
          });
          // Keep a valid station before the invalid one to catch partial merges.
          if (fields.radios) {
            backup.radios.unshift(stationRadio("new"));
          }
          expect(() => validateImportData(backup)).toThrow();
          await expect(apply(backup)).rejects.toThrow();
          expect([...radiosCollection.state.values()].map(recordData)).toEqual(
            library
          );
          expect(recordData(getSettings())).toEqual(settings);
          expect(recordData(getPlaybackSession("node"))).toEqual(session);
          expect(nodeStore.state).toBe(editor);
          expect(getCachedNamModel(modelId)).toBe('{"saved":true}');
        }
        await Promise.resolve();
        await Promise.resolve();
        expect(getCachedNamModel(modelId)).toBe('{"saved":true}');
        expect(undoNodeGraph()).toBe(true);
      } finally {
        errors.mockRestore();
      }
    }
  );

  test("replace rejects duplicate station IDs before deleting local data", async () => {
    seedLocalPatch();
    const library = [...radiosCollection.state.values()].map(recordData);
    const session = recordData(getPlaybackSession("node"));
    const settings = recordData(getSettings());
    const backup = rawBackup({
      radios: [stationRadio("new"), { ...stationRadio("other"), id: "new" }],
      sessions: { node: { graph: buildNodeGraphFromTemplate("blank") } },
      settings: { player: { mode: "dj" } },
    });
    const errors = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(replaceImportedData(backup)).rejects.toThrow(
        "Duplicate radio IDs"
      );
      expect([...radiosCollection.state.values()].map(recordData)).toEqual(
        library
      );
      expect(recordData(getPlaybackSession("node"))).toEqual(session);
      expect(recordData(getSettings())).toEqual(settings);
    } finally {
      errors.mockRestore();
    }
  });

  test.each(importers)(
    "%s rolls back an application failure before changing the patch or history",
    async (_label, apply) => {
      const modelId = await seedAuthoredPatch();
      const library = [...radiosCollection.state.values()].map(recordData);
      const settings = recordData(getSettings());
      const session = recordData(getPlaybackSession("node"));
      const editor = nodeStore.state;
      const originalInsert = radiosCollection.insert;
      const insert = spyOn(radiosCollection, "insert")
        .mockImplementationOnce(originalInsert)
        .mockImplementationOnce(() => {
          throw new Error("insert failed");
        });
      const errors = spyOn(console, "error").mockImplementation(
        () => undefined
      );
      try {
        await expect(
          apply(
            rawBackup({
              radios: [stationRadio("new"), stationRadio("other")],
              sessions: {
                node: { graph: buildNodeGraphFromTemplate("blank") },
              },
              settings: { player: { mode: "dj" } },
            })
          )
        ).rejects.toThrow("insert failed");
        await Promise.resolve();
        await Promise.resolve();
        expect([...radiosCollection.state.values()].map(recordData)).toEqual(
          library
        );
        expect(recordData(getSettings())).toEqual(settings);
        expect(recordData(getPlaybackSession("node"))).toEqual(session);
        expect(nodeStore.state).toBe(editor);
        expect(getCachedNamModel(modelId)).toBe('{"saved":true}');
      } finally {
        insert.mockRestore();
        errors.mockRestore();
      }
    }
  );

  test("a historic replacement with numeric and omitted station IDs imports successfully", async () => {
    seedLocalPatch();
    await replaceImportedData(
      validateImportData(
        rawBackup({
          radios: [
            { ...stationRadio("numeric"), id: 42 },
            { name: "No ID", streamUrl: "https://radio.example/no-id" },
          ],
          settings: {
            player: {
              mode: "multiple",
              playerType: "custom",
              restoreStateOnLoad: false,
            },
          },
          version: 1,
        })
      )
    );
    expect(
      [...radiosCollection.state.values()].map((radio) => radio.name).toSorted()
    ).toEqual(["NUMERIC", "No ID"]);
    expect(radiosCollection.state.get("42")?.enabled).toBe(true);
    expect(getSettings()?.player).toEqual({
      mode: "node",
      restoreStateOnLoad: false,
    });
  });

  for (const collection of [
    radiosCollection,
    settingsCollection,
    playbackSessionsCollection,
  ]) {
    test.each(importers)(
      `%s restores state when ${collection.id} persistence fails`,
      async (_label, apply) => {
        const modelId = await seedAuthoredPatch();
        const library = [...radiosCollection.state.values()].map(recordData);
        const settings = recordData(getSettings());
        const session = recordData(getPlaybackSession("node"));
        const editor = nodeStore.state;
        const originalAccept = collection.utils.acceptMutations;
        const accept = spyOn(
          collection.utils,
          "acceptMutations"
        ).mockImplementationOnce(async (pending) => {
          // TanStack DB takes rows only through the collection's own function.
          accept.mockRestore();
          await originalAccept(pending);
          throw new DOMException("persistence failed", "QuotaExceededError");
        });
        const errors = spyOn(console, "error").mockImplementation(
          () => undefined
        );
        const success = spyOn(toast, "success");
        const refused = spyOn(toast, "error");
        const told = spyOn(errorSdk, "captureError");
        try {
          await expect(
            apply(
              rawBackup({
                radios: [stationRadio("new")],
                sessions: {
                  node: { graph: buildNodeGraphFromTemplate("blank") },
                },
                settings: { player: { mode: "dj", restoreStateOnLoad: false } },
              })
            )
          ).rejects.toThrow("persistence failed");
          await Promise.resolve();
          await Promise.resolve();
          expect([...radiosCollection.state.values()].map(recordData)).toEqual(
            library
          );
          expect(recordData(getSettings())).toEqual(settings);
          expect(recordData(getPlaybackSession("node"))).toEqual(session);
          expect(nodeStore.state).toBe(editor);
          expect(getCachedNamModel(modelId)).toBe('{"saved":true}');
          expect(success).not.toHaveBeenCalled();
          expect(refused).toHaveBeenCalledWith(
            "This browser's storage is full"
          );
          expect(told).toHaveBeenCalledTimes(1);
        } finally {
          told.mockRestore();
          accept.mockRestore();
          errors.mockRestore();
          success.mockRestore();
          refused.mockRestore();
        }
      }
    );
  }
});

describe("mergeImportedData", () => {
  test("preserves metadataConfig when a legacy import omits it", async () => {
    await radiosCollection.stateWhenReady();

    radiosCollection.insert({
      enabled: true,
      id: "radio-1",
      metadataConfig: {
        kind: "airtime-live-info",
        urls: ["https://radio.example/api/live-info"],
      },
      name: "Existing",
      order: 1,
      streamUrl: "https://radio.example/original.mp3",
    });

    await mergeImportedData({
      exportDate: "2026-04-16T00:00:00.000Z",
      radios: [
        {
          id: "legacy-radio",
          name: "Existing",
          streamUrl: "https://radio.example/replaced.mp3",
        },
      ],
      settings: {
        player: {
          mode: "single",
        },
      },
      version: 1,
    });

    expect(radiosCollection.state.get("radio-1")).toMatchObject({
      metadataConfig: {
        kind: "airtime-live-info",
        urls: ["https://radio.example/api/live-info"],
      },
      streamUrl: "https://radio.example/replaced.mp3",
    });
  });

  test("does not overwrite restoreStateOnLoad when the import omits it", async () => {
    await settingsCollection.stateWhenReady();

    settingsCollection.insert({
      id: SETTINGS_ID,
      player: {
        mode: "single",
        restoreStateOnLoad: false,
      },
    });

    await mergeImportedData({
      exportDate: "2026-04-16T00:00:00.000Z",
      radios: [],
      settings: {
        player: {
          mode: "dj",
        },
      },
      version: 1,
    });

    expect(getSettings()?.player).toEqual({
      mode: "dj",
      restoreStateOnLoad: false,
    });
  });

  test("keeps the stored mode, normalised, when the import omits it", async () => {
    await settingsCollection.stateWhenReady();

    // A mode Node retired, as a release before Node stored it.
    await writeLegacyRecord(settingsCollection, {
      id: SETTINGS_ID,
      player: {
        mode: "multiple",
        restoreStateOnLoad: true,
      },
    });
    await jest.advanceTimersByTimeAsync(0);

    await mergeImportedData(
      validateImportData({
        exportDate: "2026-04-16T00:00:00.000Z",
        radios: [],
        settings: {
          player: {
            restoreStateOnLoad: false,
          },
        },
        version: 1,
      })
    );

    expect(getSettings()?.player).toEqual({
      mode: "node",
      restoreStateOnLoad: false,
    });
  });

  test("imports stream formats for existing and new radios", async () => {
    await radiosCollection.stateWhenReady();

    radiosCollection.insert({
      enabled: true,
      id: "radio-1",
      name: "Existing",
      order: 1,
      streamFormat: "progressive",
      streamUrl: "https://radio.example/live",
    });

    await mergeImportedData({
      exportDate: "2026-07-10T00:00:00.000Z",
      radios: [
        {
          id: "imported-existing",
          name: "Existing",
          streamFormat: "hls",
          streamUrl: "https://radio.example/live",
        },
        {
          id: "imported-new",
          name: "New",
          streamFormat: "hls",
          streamUrl: "https://radio.example/new",
        },
      ],
      settings: { player: { mode: "single" } },
      version: 3,
    });

    expect(radiosCollection.state.get("radio-1")?.streamFormat).toBe("hls");
    expect(
      [...radiosCollection.state.values()].find((radio) => radio.name === "New")
        ?.streamFormat
    ).toBe("hls");
  });

  test("keeps an existing stream format when a legacy import omits it", async () => {
    await radiosCollection.stateWhenReady();

    radiosCollection.insert({
      enabled: true,
      id: "radio-1",
      name: "Existing",
      order: 1,
      streamFormat: "hls",
      streamUrl: "https://radio.example/original",
    });

    await mergeImportedData({
      exportDate: "2026-04-16T00:00:00.000Z",
      radios: [
        {
          id: "legacy-radio",
          name: "Existing",
          streamUrl: "https://radio.example/replaced",
        },
      ],
      settings: { player: { mode: "single" } },
      version: 1,
    });

    expect(radiosCollection.state.get("radio-1")?.streamFormat).toBe("hls");
  });
});

describe("stream format imports", () => {
  test("restores stream formats when replacing radios", async () => {
    await radiosCollection.stateWhenReady();

    await replaceImportedData({
      exportDate: "2026-07-10T00:00:00.000Z",
      radios: [
        {
          id: "radio-1",
          name: "HLS Radio",
          streamFormat: "hls",
          streamUrl: "https://radio.example/live",
        },
      ],
      settings: { player: { mode: "single" } },
      version: 3,
    });

    expect(radiosCollection.state.get("radio-1")?.streamFormat).toBe("hls");
  });

  test("previews a stream-format-only update", async () => {
    await radiosCollection.stateWhenReady();

    radiosCollection.insert({
      enabled: true,
      id: "radio-1",
      name: "Existing",
      order: 1,
      streamFormat: "progressive",
      streamUrl: "https://radio.example/live",
    });

    expect(
      previewImportChanges({
        exportDate: "2026-07-10T00:00:00.000Z",
        radios: [
          {
            id: "imported-radio",
            name: "Existing",
            streamFormat: "hls",
            streamUrl: "https://radio.example/live",
          },
        ],
        settings: { player: { mode: "single" } },
        version: 3,
      })
    ).toMatchObject({ unchangedRadios: 0, updatedRadios: 1 });
  });
});

describe("Node patch backups", () => {
  /** A channel as Multiple stored it, before Node retired its role. */
  const multipleChannel = (id: string, order: number) => ({
    ...createDefaultChannel(`multi:${id}`, "node", order),
    role: "multiple",
  });
  const multipleSession = {
    activeChannelId: null,
    channels: [
      {
        ...multipleChannel("nts", 1),
        muted: true,
        radio: stationRadio("nts"),
        volume: 0.4,
      },
      {
        ...multipleChannel("kexp", 0),
        radio: stationRadio("kexp"),
        volume: 0.8,
      },
      // Neither in the backup nor saved here.
      {
        ...multipleChannel("gone", 2),
        radio: stationRadio("gone"),
      },
    ],
    id: "multiple",
    masterVolume: 0.5,
  };

  test.each([
    ["merge", mergeImportedData],
    ["replace", replaceImportedData],
  ])(
    "%s restores the authored master level, including mute",
    async (_label, apply) => {
      seedLocalPatch();
      for (const masterVolume of [0, 0.42, 1]) {
        await apply(
          rawBackup({
            sessions: {
              node: {
                graph: buildNodeGraphFromTemplate("blank"),
                masterVolume,
              },
            },
          })
        );
        expect(getPlaybackSession("node")?.masterVolume).toBe(masterVolume);
      }
    }
  );

  test.each([
    ["merge", mergeImportedData],
    ["replace", replaceImportedData],
  ])(
    "%s imports a Multiple backup as Node with an equivalent patch",
    async (_label, apply) => {
      settingsCollection.insert({
        id: SETTINGS_ID,
        player: { mode: "single", restoreStateOnLoad: true },
      });

      await apply(
        validateImportData(
          rawBackup({
            radios: [stationRadio("kexp"), stationRadio("nts")],
            sessions: { multiple: multipleSession },
            settings: { player: { mode: "multiple" } },
          })
        )
      );

      expect(getSettings()?.player.mode).toBe("node");
      const session = getPlaybackSession("node");
      const stations = session?.graph?.nodes.flatMap((node) =>
        node.type === "station" ? [node] : []
      );
      // Multiple's order, volumes and mutes, each Station wired to Speakers.
      expect(
        stations?.map((node) => [node.id, node.data.volume, node.data.muted])
      ).toEqual([
        ["src-kexp", 0.8, false],
        ["src-nts", 0.4, true],
      ]);
      expect(
        session?.graph?.edges.map((edge) => `${edge.source}->${edge.target}`)
      ).toEqual(["src-kexp->speakers", "src-nts->speakers"]);
      expect(session?.channels.map((channel) => channel.id)).toEqual([
        "n:src-kexp",
        "n:src-nts",
      ]);
      expect(
        playbackSessionsCollection.state.has(LEGACY_MULTIPLE_SESSION_ID)
      ).toBe(false);
      expect(session?.masterVolume).toBe(0.5);
    }
  );

  test("an exported patch round-trips, FX, a fader and viewport included", async () => {
    saveRadio(stationRadio("kexp"), 0);
    saveRadio(stationRadio("nts"), 1);
    settingsCollection.insert({
      id: SETTINGS_ID,
      player: { mode: "node", restoreStateOnLoad: true },
    });
    const authored = nodeGraphSchema.parse({
      edges: [
        cable("src-kexp", "room"),
        cable("room", "speakers"),
        {
          ...cable("src-nts", "blend"),
          gain: 0.5,
          muted: true,
          targetHandle: "in:audio:b",
        },
        cable("blend", "speakers"),
      ],
      nodes: [
        stationInput("kexp"),
        stationInput("nts"),
        {
          data: { effect: createNodeEffectConfig("Reverb", "room") },
          id: "room",
          position: { x: 240, y: 0 },
          type: "Reverb",
        },
        {
          data: { position: 0.2 },
          id: "blend",
          position: { x: 240, y: 200 },
          type: "crossfade",
        },
        speakersInput,
      ],
      version: 3,
      viewport: { x: 12, y: -8, zoom: 0.75 },
    } satisfies NodeGraphInput);
    playbackSessionsCollection.insert(
      buildNodeSessionFromGraph(authored, 0.23)
    );
    const graph = getPlaybackSession("node")?.graph;
    const json = JSON.stringify(await createDatabaseExport());

    // The patch moves on after the backup.
    playbackSessionsCollection.delete("node");
    playbackSessionsCollection.insert(
      buildNodeSessionFromGraph(buildNodeGraphFromTemplate("blank"))
    );
    await replaceImportedData(parseImportData(json));

    expect(graph?.nodes.map((node) => node.id)).toContain("room");
    expect(graph?.nodes.find((node) => node.id === "blend")?.data).toEqual({
      position: 0.2,
    });
    expect(getPlaybackSession("node")?.graph).toEqual(graph);
    expect(getPlaybackSession("node")?.masterVolume).toBe(0.23);
    expect(
      getPlaybackSession("node")?.channels.map((channel) => [
        channel.id,
        channel.effects.map((effect) => effect.id),
      ])
    ).toEqual([
      ["n:src-kexp", ["room"]],
      ["n:src-nts", []],
    ]);
  });

  test("a v1 patch imports as today's, with a default strip on every source", async () => {
    seedLocalPatch();
    const v1 = {
      edges: [cable("src-kexp", "speakers")],
      nodes: [
        { ...stationInput("kexp"), data: { radio: stationRadio("kexp") } },
        speakersInput,
      ],
      version: 1,
    };

    await replaceImportedData(rawBackup({ sessions: { node: { graph: v1 } } }));

    const graph = getPlaybackSession("node")?.graph;
    expect(graph?.version).toBe(NODE_GRAPH_VERSION);
    expect(
      graph?.nodes.find((node) => node.id === "src-kexp")?.data
    ).toMatchObject({ strip: { pan: 0, solo: false, trimDb: 0 } });
  });

  test("a backup with a Distortion beside the dry sound plays as loud as before", async () => {
    seedLocalPatch();
    const page: { crossOriginIsolated?: boolean } = globalThis;
    const { AudioWorkletNode } = globalThis;
    page.crossOriginIsolated = true;
    Object.assign(globalThis, { AudioWorkletNode: class {} });
    const effect = {
      amount: 50,
      dryWet: 1,
      enabled: true,
      id: "dist",
      inputGain: 1,
      order: 0,
      outputGain: 1,
      oversample: "2x",
      type: "distortion",
    };
    const graph = {
      edges: [
        cable("src-kexp", "dist"),
        cable("src-kexp", "speakers"),
        cable("dist", "speakers"),
      ],
      nodes: [
        stationInput("kexp"),
        { data: { effect }, id: "dist", position, type: "distortion" },
        speakersInput,
      ],
      version: 3,
    };
    try {
      await replaceImportedData(
        parseImportData(
          JSON.stringify(rawBackup({ sessions: { node: { graph } } }))
        )
      );
    } finally {
      delete page.crossOriginIsolated;
      Object.assign(globalThis, { AudioWorkletNode });
    }

    const stored = getPlaybackSession("node")?.graph;
    expect(stored?.nodes[1]?.type).toBe("Waveshaper");
    expect(stored?.edges.map(({ gain }) => gain)).toEqual(
      [Math.SQRT1_2, Math.SQRT1_2, 1].map((gain) => expect.closeTo(gain, 10))
    );
  });

  test("a patch from Safari is turned down once, and a new backup keeps it", async () => {
    seedLocalPatch();
    const graph = {
      edges: [
        cable("src-kexp", "echo"),
        cable("src-kexp", "speakers"),
        cable("echo", "speakers"),
      ],
      nodes: [
        stationInput("kexp"),
        {
          data: {
            effect: {
              ...createNodeEffectConfig("Delay", "echo"),
              enabled: true,
            },
          },
          id: "echo",
          position,
          type: "Delay",
        },
        speakersInput,
      ],
      version: 3,
    };
    const open = async (text: string) => {
      await replaceImportedData(parseImportData(text));
      return getPlaybackSession("node")?.graph?.edges.map(({ gain }) => gain);
    };
    const settled = [Math.SQRT1_2, Math.SQRT1_2, 1].map((gain) =>
      expect.closeTo(gain, 10)
    );

    const before = JSON.stringify(rawBackup({ sessions: { node: { graph } } }));
    expect(await open(before)).toEqual(settled);
    const now = backupText(await createDatabaseExport());
    expect(await open(now)).toEqual(settled);
  });

  test("a large Start from Multiple patch round-trips", async () => {
    // Start from Multiple preserves every saved Station through export and import.
    const radios = Array.from({ length: 26 }, (_, index) =>
      stationRadio(`station-${index}`)
    );
    for (const [index, radio] of radios.entries()) {
      saveRadio(radio, index);
    }
    const graph = buildNodeGraphFromTemplate("start-from-multiple", {
      saved: [...radiosCollection.state.values()],
    });
    expect(graph.nodes.filter((node) => node.type === "station")).toHaveLength(
      26
    );
    playbackSessionsCollection.insert(buildNodeSessionFromGraph(graph));
    const json = JSON.stringify(await createDatabaseExport());
    playbackSessionsCollection.delete("node");
    playbackSessionsCollection.insert(
      buildNodeSessionFromGraph(buildNodeGraphFromTemplate("blank"))
    );

    await replaceImportedData(parseImportData(json));

    expect(getPlaybackSession("node")?.graph).toEqual(graph);
  });

  test("a share link never carries a patch", async () => {
    const local = seedLocalPatch();
    const imported = buildNodeGraphFromTemplate("blank");
    const payload = LZString.compressToBase64(
      JSON.stringify(rawBackup({ sessions: { node: { graph: imported } } }))
    );

    const data = importFromUrl(
      `https://radio.example/import#data=${encodeURIComponent(payload)}`
    );
    await mergeImportedData(data);

    expect(data.sessions).toBeUndefined();
    expect(getPlaybackSession("node")?.graph).toEqual(local);
  });

  test("a share link with an invalid patch still imports its stations", () => {
    const payload = LZString.compressToBase64(
      JSON.stringify(
        rawBackup({
          namModels: { invalid: "invalid model" },
          radios: [stationRadio("kexp")],
          sessions: { node: { graph: { version: 1 } } },
        })
      )
    );

    const data = importFromUrl(
      `https://radio.example/import#data=${encodeURIComponent(payload)}`
    );

    expect(data.radios.map((radio) => radio.name)).toEqual(["KEXP"]);
  });

  test("a merge points imported Stations at the records it keeps", async () => {
    // Renamed here since the backup, so the backup's KEXP merges as new.
    saveRadio({ ...stationRadio("kexp"), name: "KEXP at home" });
    // Saved here under another id; the merge matches it by name.
    saveRadio({ ...stationRadio("nts-local"), name: "NTS" }, 1);
    const nts = { ...stationRadio("nts"), name: "NTS" };
    const graph = nodeGraphSchema.parse({
      edges: [cable("src-kexp", "speakers"), cable("src-nts", "speakers")],
      nodes: [
        stationInput("kexp"),
        { data: { radio: nts }, id: "src-nts", position, type: "station" },
        speakersInput,
      ],
      version: 3,
    });

    await mergeImportedData(
      rawBackup({
        radios: [stationRadio("kexp"), nts],
        sessions: { node: { graph } },
      })
    );

    const inserted = [...radiosCollection.state.values()].find(
      (radio) => radio.name === "KEXP"
    );
    if (!inserted) {
      throw new Error("Expected the backup's KEXP to merge as new");
    }
    expect(inserted.id).not.toBe("kexp");
    const stationIds = getPlaybackSession("node")
      ?.graph?.nodes.filter((node) => node.type === "station")
      .map((node) =>
        node.type === "station" ? String(node.data.radio?.id) : null
      );
    expect(stationIds).toEqual([inserted.id, "nts-local"]);
  });

  test("an import replaces the open patch as one undo step", async () => {
    const local = seedLocalPatch();
    loadNodeGraph(local);
    const imported = buildNodeGraphFromTemplate("blank");

    await mergeImportedData(
      rawBackup({ sessions: { node: { graph: imported } } })
    );

    expect(nodeStore.state.graph).toEqual(imported);
    expect(getPlaybackSession("node")?.graph).toEqual(imported);
    expect(undoNodeGraph()).toBe(true);
    expect(nodeStore.state.graph).toBe(local);
  });

  test.each([
    ["merge", mergeImportedData],
    ["replace", replaceImportedData],
  ])(
    "%s restores the default level for a legacy graph-only backup",
    async (_label, apply) => {
      seedLocalPatch();
      playbackSessionsCollection.update("node", (draft) => {
        draft.masterVolume = 0.2;
      });

      await apply(
        rawBackup({
          sessions: { node: { graph: buildNodeGraphFromTemplate("blank") } },
        })
      );

      expect(getPlaybackSession("node")?.masterVolume).toBe(1);
    }
  );

  test.each([
    ["merge", mergeImportedData],
    ["replace", replaceImportedData],
  ])(
    "%s applies the imported Speakers level while Node plays",
    async (_label, apply) => {
      seedLocalPatch();
      settingsCollection.update(SETTINGS_ID, (draft) => {
        draft.player.mode = "node";
      });
      const snapshot = playingMode("node");
      const { getNodePlayback } = await import("@/lib/node-playback");
      // Node applies its master at its outputs, which re-read the session.
      const outputs = spyOn(getNodePlayback(), "masterVolumeChanged");

      await apply(
        rawBackup({
          sessions: {
            node: {
              graph: buildNodeGraphFromTemplate("blank"),
              masterVolume: 0.1,
            },
          },
          settings: { player: { mode: "node" } },
        })
      );
      await jest.advanceTimersByTimeAsync(0);

      expect(getPlaybackSession("node")?.masterVolume).toBe(0.1);
      expect(outputs).toHaveBeenCalled();
      outputs.mockRestore();
      snapshot.mockRestore();
    }
  );

  test.each(["node", "single"] as const)(
    "an import that names %s leaves the level alone while Single plays",
    async (mode) => {
      const { getNodePlayback } = await import("../node-playback");
      seedLocalPatch();
      // The setting may name Node at once; Single plays until Node activates.
      const snapshot = playingMode("single");
      const outputs = spyOn(getNodePlayback(), "masterVolumeChanged");
      const last = modes.player;
      const { player } = openFake();
      player.change({ channels: { single: { volume: 0.9 } } });
      modes.player = player;
      try {
        const { mix } = player;
        await mergeImportedData(
          rawBackup({
            sessions: {
              node: {
                graph: buildNodeGraphFromTemplate("blank"),
                masterVolume: 0.1,
              },
            },
            settings: { player: { mode } },
          })
        );
        await jest.advanceTimersByTimeAsync(0);
        expect(getSettings()?.player.mode).toBe(mode);
        expect(outputs).not.toHaveBeenCalled();
        expect(player.mix).toBe(mix);
      } finally {
        modes.player = last;
        outputs.mockRestore();
        snapshot.mockRestore();
      }
    }
  );

  test.each([-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY, "0.3", null])(
    "an invalid master level %p fails before changing the library, patch or history",
    async (masterVolume) => {
      const local = seedLocalPatch();
      loadNodeGraph(local);
      const { history } = nodeStore.state;
      const backup = rawBackup({
        radios: [stationRadio("new")],
        sessions: {
          node: { graph: buildNodeGraphFromTemplate("blank"), masterVolume },
        },
        settings: { player: { mode: "dj", restoreStateOnLoad: false } },
      });
      const log = spyOn(console, "error").mockImplementation(() => undefined);
      try {
        expect(() => validateImportData(backup)).toThrow(
          "Invalid Node master volume"
        );
        await expect(mergeImportedData(backup)).rejects.toThrow(
          "Invalid Node master volume"
        );
        await expect(replaceImportedData(backup)).rejects.toThrow(
          "Invalid Node master volume"
        );
      } finally {
        log.mockRestore();
      }

      expect([...radiosCollection.state.keys()]).toEqual(["kexp"]);
      expect(getSettings()?.player).toEqual({
        mode: "single",
        restoreStateOnLoad: true,
      });
      expect(getPlaybackSession("node")?.graph).toEqual(local);
      expect(getPlaybackSession("node")?.masterVolume).toBe(1);
      expect(nodeStore.state.graph).toBe(local);
      expect(nodeStore.state.history).toBe(history);
    }
  );

  test("preview identifies patch and Speakers level replacement", () => {
    seedLocalPatch();
    expect(
      previewImportChanges(
        rawBackup({
          sessions: {
            node: {
              graph: buildNodeGraphFromTemplate("blank"),
              masterVolume: 0,
            },
          },
        })
      ).nodePatch
    ).toEqual({ masterVolume: 0, replacesNewerVersion: false });
    expect(previewImportChanges(rawBackup({})).nodePatch).toBeUndefined();
  });

  test("an explicit backup import can replace a future read-only patch", async () => {
    const session = buildNodeSessionFromGraph(
      buildNodeGraphFromTemplate("starter")
    );
    const graph = { ...session.graph, futureField: "keep me", version: NEWER };
    await writeLegacyRecord(playbackSessionsCollection, { ...session, graph });
    await jest.advanceTimersByTimeAsync(0);
    loadNodeGraphMigration(migrateNodeGraph(graph));
    const imported = buildNodeGraphFromTemplate("blank");

    await mergeImportedData(
      rawBackup({ sessions: { node: { graph: imported } } })
    );

    expect(getPlaybackSession("node")?.graph).toEqual(imported);
    expect(nodeStore.state.graph).toEqual(imported);
    expect(nodeStore.state.readOnlyVersion).toBeNull();
    expect(undoNodeGraph()).toBe(false);
  });

  // A later release may change any shape, `nodes` included.
  test.each([
    ["`nodes` that is not a list", { nodes: { amp: { type: "NeuralAmp" } } }],
    [
      "FX nodes of another shape",
      {
        nodes: [
          null,
          { type: "NeuralAmp" },
          { data: { effect: "amp" }, type: "NeuralAmp" },
          {
            data: { effect: { chains: 7, type: "AudioEffectComposite" } },
            type: "AudioEffectComposite",
          },
          {
            data: { effect: { modelId: 7, type: "NeuralAmp" } },
            type: "NeuralAmp",
          },
        ],
      },
    ],
  ])(
    "a backup does not fail on a future patch with %s",
    async (_label, shape) => {
      const session = buildNodeSessionFromGraph(
        buildNodeGraphFromTemplate("starter")
      );
      const graph = { ...shape, version: NEWER };
      await writeLegacyRecord(playbackSessionsCollection, {
        ...session,
        graph,
      });
      await jest.advanceTimersByTimeAsync(0);

      const exported = await createDatabaseExport();

      expect(exported.sessions?.node?.graph).toEqual(graph);
      expect(exported.namModels).toBeUndefined();
      expect(exported.missingNamModels).toBeUndefined();
    }
  );

  const invalidGraphs: [string, unknown, RegExp][] = [
    [
      "a cable into a port of an unknown kind",
      {
        edges: [cable("src-a", "speakers", { targetHandle: "in:video:main" })],
        nodes: [stationInput("a"), speakersInput],
        version: 1,
      },
      INVALID_PATCH,
    ],
    [
      "a delay-free cycle",
      {
        edges: [
          cable("src-a", "mix"),
          cable("mix", "echo"),
          cable("echo", "speakers"),
          cable("echo", "mix", { id: "back" }),
        ],
        nodes: [
          stationInput("a"),
          { data: {}, id: "mix", position, type: "merge" },
          {
            data: { effect: createNodeEffectConfig("Delay", "echo") },
            id: "echo",
            position,
            type: "Delay",
          },
          speakersInput,
        ],
        version: 1,
      },
      NEEDS_LOOP,
    ],
    [
      "a cable to a missing node",
      {
        edges: [cable("src-a", "nowhere")],
        nodes: [stationInput("a"), speakersInput],
        version: 1,
      },
      INVALID_PATCH,
    ],
    [
      "a patch from a newer version",
      { edges: [], nodes: [speakersInput], version: NEWER },
      NEWER_VERSION,
    ],
  ];

  test.each(invalidGraphs)(
    "refuses %s and changes nothing",
    async (_label, graph, message) => {
      const local = seedLocalPatch();
      const backup = rawBackup({
        radios: [stationRadio("new")],
        sessions: { node: { graph } },
        settings: { player: { mode: "dj", restoreStateOnLoad: false } },
      });

      expect(() => validateImportData(backup)).toThrow(message);
      await expect(mergeImportedData(backup)).rejects.toThrow(message);
      await expect(replaceImportedData(backup)).rejects.toThrow(message);

      expect([...radiosCollection.state.keys()]).toEqual(["kexp"]);
      expect(getSettings()?.player).toEqual({
        mode: "single",
        restoreStateOnLoad: true,
      });
      expect(getPlaybackSession("node")?.graph).toEqual(local);
    }
  );

  test.each([
    ["sessions that are not an object", { sessions: "node" }],
    ["a Multiple session without channels", { sessions: { multiple: {} } }],
  ])("refuses %s", (_label, fields) => {
    expect(() => validateImportData(rawBackup(fields))).toThrow();
  });

  test("a backup without a patch leaves the stored one alone", async () => {
    const local = seedLocalPatch();

    await mergeImportedData(
      rawBackup({ settings: { player: { mode: "node" } } })
    );

    expect(getPlaybackSession("node")?.graph).toEqual(local);
    expect(getSettings()?.player.mode).toBe("node");
  });
});

describe("local NAM file backups", () => {
  const dataSnapshot = (value: unknown) =>
    JSON.stringify(value, (key, current: unknown) =>
      key.startsWith("$") ? undefined : current
    );
  const bytes = '{"version":"0.5.2","weights":[1,2,3]}';
  const importers = [
    ["merge", mergeImportedData],
    ["replace", replaceImportedData],
  ] as const;

  function patchWithModel(modelId: string): NodeGraph {
    return nodeGraphSchema.parse({
      edges: [cable("src-kexp", "amp"), cable("amp", "speakers")],
      nodes: [
        stationInput("kexp"),
        {
          data: {
            effect: {
              ...createNodeEffectConfig("NeuralAmp", "amp"),
              modelData: null,
              modelId,
              modelName: "amp.nam",
              modelUrl: null,
            },
          },
          id: "amp",
          position,
          type: "NeuralAmp",
        },
        speakersInput,
      ],
      version: 3,
    });
  }

  test("a backup keeps the local models of a future patch", async () => {
    const session = buildNodeSessionFromGraph(
      buildNodeGraphFromTemplate("starter")
    );
    const modelId = createLocalNamModelId();
    await saveNamModel(modelId, bytes);
    const graph = { ...patchWithModel(modelId), version: NEWER };
    await writeLegacyRecord(playbackSessionsCollection, { ...session, graph });
    await jest.advanceTimersByTimeAsync(0);

    const exported = await createDatabaseExport();

    expect(exported.sessions?.node?.graph).toEqual(graph);
    expect(exported.namModels).toEqual({ [modelId]: bytes });
    expect(exported.missingNamModels).toBeUndefined();
    await deleteNamModel(modelId);
  });

  test("a backup with a past show can be read by older releases, too", async () => {
    const platformMetadata = {
      itemType: "episode",
      platform: "radio-shows",
      url: "https://lyl.live/episode/ghettology-3",
    } as const;
    saveRadio({ ...stationRadio("kexp"), platformMetadata });
    const text = backupText(await createDatabaseExport());
    expect(recordOf(text).radios).toMatchObject([
      { platformMetadata: { itemType: "track", platform: "static-audio" } },
    ]);
    expect(parseImportData(text).radios).toMatchObject([{ platformMetadata }]);
  });

  test("a backup with Node data is version 3, a library-only one version 2", async () => {
    seedLocalPatch();
    const seeded = await createDatabaseExport();
    expect(seeded.version).toBe(3);

    await resetCollections();
    saveRadio(stationRadio("kexp"));
    settingsCollection.insert({
      id: SETTINGS_ID,
      player: { mode: "single", restoreStateOnLoad: true },
    });
    const libraryOnly = await createDatabaseExport();
    expect(libraryOnly.version).toBe(2);

    settingsCollection.update(SETTINGS_ID, (draft) => {
      draft.player.mode = "node";
    });
    const withNode = await createDatabaseExport();
    expect(withNode.version).toBe(3);
  });

  test.each(importers)(
    "%s restores model bytes into a clean store",
    async (_label, apply) => {
      seedLocalPatch();
      const modelId = createLocalNamModelId();
      await saveNamModel(modelId, bytes);
      playbackSessionsCollection.update("node", (draft) => {
        draft.graph = patchWithModel(modelId);
      });
      const exported = await createDatabaseExport();
      expect(exported.namModels).toEqual({ [modelId]: bytes });
      await resetCollections();
      await deleteNamModel(modelId);

      await apply(parseImportData(JSON.stringify(exported)));

      const model = getPlaybackSession("node")?.graph?.nodes.find(
        (node) => node.type === "NeuralAmp"
      );
      if (
        model?.type !== "NeuralAmp" ||
        model.data.effect.type !== "NeuralAmp"
      ) {
        throw new Error("Expected imported NAM effect");
      }
      const restoredId = model.data.effect.modelId;
      expect(restoredId).not.toBe(modelId);
      expect(model.data.effect.modelData).toBeNull();
      expect(await getNamModel(restoredId)).toBe(bytes);
      expect(getPlaybackSession("node")?.channels[0]?.effects[0]?.id).toBe(
        "amp"
      );
      await deleteNamModel(restoredId);
    }
  );

  test.each(importers)(
    "%s turns an old patch with a local model down once",
    async (_label, apply) => {
      const modelId = createLocalNamModelId();
      const { edges, nodes, version } = patchWithModel(modelId);
      const beside = [...edges, cable("src-kexp", "speakers")];
      const graph = { edges: beside, nodes, version };

      await apply(
        rawBackup({
          namModels: { [modelId]: bytes },
          sessions: { node: { graph } },
        })
      );

      const saved = getPlaybackSession("node")?.graph;
      expect(saved?.edges.map(({ gain }) => gain)).toEqual(
        [Math.SQRT1_2, 1, Math.SQRT1_2].map((gain) => expect.closeTo(gain, 10))
      );
      const model = saved?.nodes.find(({ id }) => id === "amp");
      const amp = model?.type === "NeuralAmp" ? model.data.effect : undefined;
      if (amp?.type !== "NeuralAmp") {
        throw new Error("Expected the imported amp");
      }
      await deleteNamModel(present(amp.modelId));
    }
  );

  test.each(importers)(
    "%s rejects malformed model bytes before changing any state",
    async (_label, apply) => {
      const local = seedLocalPatch();
      loadNodeGraph(local);
      const modelId = createLocalNamModelId();
      await saveNamModel(modelId, bytes);
      const library = dataSnapshot([...radiosCollection.state.values()]);
      const settings = dataSnapshot(getSettings());
      const session = dataSnapshot(getPlaybackSession("node"));
      const editor = nodeStore.state;
      const errors = spyOn(console, "error").mockImplementation(
        () => undefined
      );
      try {
        await expect(
          apply(
            rawBackup({
              namModels: { [modelId]: "[]" },
              radios: [stationRadio("new")],
              sessions: { node: { graph: patchWithModel(modelId) } },
              settings: { player: { mode: "dj" } },
            })
          )
        ).rejects.toThrow("NAM model must contain a JSON object");
        expect(dataSnapshot([...radiosCollection.state.values()])).toBe(
          library
        );
        expect(dataSnapshot(getSettings())).toBe(settings);
        expect(dataSnapshot(getPlaybackSession("node"))).toBe(session);
        expect(nodeStore.state).toBe(editor);
        expect(await getNamModel(modelId)).toBe(bytes);
      } finally {
        errors.mockRestore();
        await deleteNamModel(modelId);
      }
    }
  );

  test.each(importers)(
    "%s removes staged assets after collection persistence fails",
    async (_label, apply) => {
      const local = seedLocalPatch();
      loadNodeGraph(local);
      const modelId = createLocalNamModelId();
      const stagedId = createLocalNamModelId();
      const uuid = spyOn(crypto, "randomUUID").mockReturnValueOnce(
        stagedId.slice("local-nam:".length) as ReturnType<
          typeof crypto.randomUUID
        >
      );
      const library = dataSnapshot([...radiosCollection.state.values()]);
      const settings = dataSnapshot(getSettings());
      const session = dataSnapshot(getPlaybackSession("node"));
      const editor = nodeStore.state;
      const originalAccept = settingsCollection.utils.acceptMutations;
      const accept = spyOn(
        settingsCollection.utils,
        "acceptMutations"
      ).mockImplementationOnce(async (pending) => {
        // TanStack DB takes rows only through the collection's own function.
        accept.mockRestore();
        await originalAccept(pending);
        throw new Error("model import persistence failed");
      });
      const errors = spyOn(console, "error").mockImplementation(
        () => undefined
      );
      try {
        await expect(
          apply(
            rawBackup({
              namModels: { [modelId]: bytes },
              radios: [stationRadio("new")],
              sessions: { node: { graph: patchWithModel(modelId) } },
              settings: { player: { mode: "dj" } },
            })
          )
        ).rejects.toThrow("model import persistence failed");
        expect(dataSnapshot([...radiosCollection.state.values()])).toBe(
          library
        );
        expect(dataSnapshot(getSettings())).toBe(settings);
        expect(dataSnapshot(getPlaybackSession("node"))).toBe(session);
        expect(nodeStore.state).toBe(editor);
        expect(await getNamModel(stagedId)).toBeNull();
        expect(await getNamModel(modelId)).toBeNull();
      } finally {
        uuid.mockRestore();
        accept.mockRestore();
        errors.mockRestore();
      }
    }
  );

  test.each(importers)(
    "%s imports a backup made without a model missing on its device",
    async (_label, apply) => {
      seedLocalPatch();
      const goneId = createLocalNamModelId();
      playbackSessionsCollection.update("node", (draft) => {
        draft.graph = patchWithModel(goneId);
      });
      const warnings = spyOn(console, "warn").mockImplementation(
        () => undefined
      );
      try {
        // The model's file is gone, yet stations and the patch back up.
        const exported = await createDatabaseExport();
        expect(exported.missingNamModels).toEqual([goneId]);
        expect(exported.namModels).toBeUndefined();
        expect(exported.radios).toHaveLength(1);
        await resetCollections();

        await apply(parseImportData(JSON.stringify(exported)));
      } finally {
        warnings.mockRestore();
      }

      const amp = getPlaybackSession("node")?.graph?.nodes.find(
        (node) => node.type === "NeuralAmp"
      );
      if (amp?.type !== "NeuralAmp" || amp.data.effect.type !== "NeuralAmp") {
        throw new Error("Expected imported NAM effect");
      }
      expect(amp.data.effect.modelId).toBeNull();
    }
  );

  test("a legacy backup without available model bytes reports the missing model, and Sentry doesn't hear its name", async () => {
    const sentry = openSentry();
    let told: Awaited<ReturnType<typeof sentry.finish>>;
    const local = seedLocalPatch();
    loadNodeGraph(local);
    const missingId = createLocalNamModelId();
    const errorToast = spyOn(toast, "error");
    const errors = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(
        replaceImportedData(
          rawBackup({
            sessions: { node: { graph: patchWithModel(missingId) } },
          })
        )
      ).rejects.toThrow("Missing local NAM model: amp.nam");
      expect(errorToast).toHaveBeenCalledWith(
        "Missing local NAM model: amp.nam"
      );
      expect(getPlaybackSession("node")?.graph).toEqual(local);
      expect(nodeStore.state.graph).toEqual(local);
    } finally {
      errorToast.mockRestore();
      errors.mockRestore();
      jest.useRealTimers();
      told = await sentry.finish();
      jest.useFakeTimers();
    }
    expect(told.events.map(({ tags }) => tags?.operation)).toEqual([
      "importNamModels",
    ]);
    expect(told.text).not.toContain("amp.nam");
  });
});

describe("found songs in a backup", () => {
  const song = (id: string, foundAt = 1) => ({
    artist: "Aphex Twin",
    foundAt,
    id,
    station: "NTS 1",
    title: `Song ${id}`,
  });
  const ids = () => getFoundSongs().map(({ id }) => id);
  const backupOf = async (songs: ReturnType<typeof song>[]) => {
    foundSongsCollection.insert(songs);
    const backup = JSON.stringify(await createDatabaseExport());
    await resetCollections();
    return backup;
  };

  test("come back, for a release that knows them and without harm for one that doesn't", async () => {
    const backup = await backupOf([song("a", 1), song("b", 2)]);
    // Older releases take version 2 and read the parts they know.
    expect(recordOf(backup).version).toBe(2);
    foundSongsCollection.insert(song("c", 3));
    const data = parseImportData(backup);
    expect(previewImportChanges(data).newSongs).toBe(2);
    await mergeImportedData(data);
    expect(ids()).toEqual(["c", "b", "a"]);
    expect(getFoundSongs()[2]).toEqual(song("a", 1));
    // Again, nothing is there twice.
    expect(previewImportChanges(data).newSongs).toBeUndefined();
    await mergeImportedData(data);
    expect(ids()).toEqual(["c", "b", "a"]);
    await replaceImportedData(data);
    expect(ids()).toEqual(["b", "a"]);
  });

  test("a backup without them leaves the kept ones alone", async () => {
    const backup = await backupOf([]);
    expect(recordOf(backup).foundSongs).toBeUndefined();
    foundSongsCollection.insert(song("a"));
    await replaceImportedData(parseImportData(backup));
    await mergeImportedData(parseImportData(backup));
    expect(ids()).toEqual(["a"]);
  });

  test("what doesn't read as a song is left out, and a share link brings none", async () => {
    const data = recordOf(await backupOf([song("a")]));
    instanceOf(Array, data.foundSongs).push({ id: "broken" }, null, "text");
    const raw = JSON.stringify(data);
    expect(parseImportData(raw).foundSongs).toEqual([song("a")]);
    expect(parseImportData(raw, "share-link").foundSongs).toBeUndefined();
    data.foundSongs = "nonsense";
    expect(parseImportData(JSON.stringify(data)).foundSongs).toEqual([]);
  });

  test("only the newest 300 stay", async () => {
    const backup = await backupOf(
      Array.from({ length: 299 }, (_, index) =>
        song(`old-${index}`, index + 10)
      )
    );
    foundSongsCollection.insert([
      song("new", 1000),
      song("oldest", 1),
      song("older", 2),
    ]);
    await jest.advanceTimersByTimeAsync(0);
    await mergeImportedData(parseImportData(backup));
    expect(ids()).toHaveLength(300);
    expect(ids()[0]).toBe("new");
    expect(ids().at(-1)).toBe("old-0");
  });

  test("a refused import changes none of them", async () => {
    const backup = parseImportData(await backupOf([song("a")]));
    foundSongsCollection.insert(song("b"));
    const [radio] = radiosCollection.toArray;
    const twice = { id: "same", name: "One", streamUrl: "https://one.test" };
    expect(radio).toBeUndefined();
    await expect(
      replaceImportedData({
        ...backup,
        radios: [twice, { ...twice, name: "Two" }],
      })
    ).rejects.toThrow();
    expect(ids()).toEqual(["b"]);
  });
});
