import { captureError } from "@avoid.quest/error";
import { createTransaction } from "@tanstack/react-db";
import LZString from "lz-string";
import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import { getBrowserStorage, whyNotSaved } from "@/lib/browser-storage";
import {
  getSettings,
  radiosCollection,
  sessionRadiosCollection,
  settingsCollection,
} from "@/lib/collections";
import type { RadioRecord } from "@/lib/collections";
import {
  foundSongsCollection,
  getFoundSongs,
  importFoundSongs,
  newSongsIn,
  readFoundSongs,
} from "@/lib/collections/found-songs";
import {
  buildNodeGraphFromMultipleRecord,
  createKeptRadioTest,
} from "@/lib/collections/migrations/multiple-to-node";
import {
  prepareNodeSessionGraph,
  writeNodeSessionGraph,
} from "@/lib/collections/node-session-graph";
import { playbackSessionsCollection } from "@/lib/collections/playback-sessions";
import { flushPlaybackSessionWrites } from "@/lib/collections/session-writes";
import {
  readStoredSession,
  withBalanceMark,
} from "@/lib/collections/stored-retired-effects";
import {
  forOlderReleases,
  readNewerSource,
} from "@/lib/collections/stored-sources";
import { openNodeGraph } from "@/lib/node-graph/moved-fx";
import {
  commitNodeGraph,
  loadNodeGraph,
  nodeStore,
} from "@/lib/node-graph/node-store";
import {
  isRadioSourceNode,
  migrateNodeGraph,
  withNodeData,
} from "@/lib/node-graph/schema";
import type { GraphNode, NodeGraph } from "@/lib/node-graph/schema";
import { validate } from "@/lib/node-graph/validate";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";
import { reportFailureOf } from "@/lib/report-failure";

import { generateId } from "../types";
import type { DatabaseExport, ImportPreview } from "../types";
import {
  exportNamModels,
  hasLocalNamModels,
  prepareImportedNamModels,
  validateMissingNamModels,
  validateNamModelBackup,
} from "./nam-backup";

const LIBRARY_EXPORT_VERSION = 2;
const EXPORT_VERSION = 3;
const STORAGE_KEY_LAST_EXPORT = "radioproxy_last_export";
const DATA_FRAGMENT_LENGTH = 6;
const SETTINGS_ID = "app-settings";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeImportedSettings(
  importedPlayer: unknown
): DatabaseExport["settings"]["player"] {
  if (importedPlayer !== undefined && !isRecord(importedPlayer)) {
    throw new Error("Invalid player settings");
  }
  const importedMode = importedPlayer?.mode ?? undefined;
  const mode =
    importedMode === undefined ? undefined : normalizePlayerMode(importedMode);
  const restore = importedPlayer?.restoreStateOnLoad;
  const { player } = settingsCollection.validateData(
    { id: SETTINGS_ID, player: { mode, restoreStateOnLoad: restore } },
    "insert"
  );
  return {
    mode,
    restoreStateOnLoad:
      restore === undefined ? undefined : player.restoreStateOnLoad,
  };
}

function parseImportedNodeGraph(raw: unknown): NodeGraph {
  const migration = openNodeGraph(raw);
  if (migration.status === "read-only") {
    throw new Error("Incompatible patch - it is from a newer version");
  }
  if (migration.status === "invalid") {
    throw new Error(`Invalid patch: ${migration.error}`);
  }
  const [issue] = validate(migration.graph);
  if (issue) {
    throw new Error(`Invalid patch: ${issue.message}`);
  }
  return migration.graph;
}

function readImportedNodePatch(importData: DatabaseExport): NodeGraph | null {
  const { sessions } = importData;
  if (sessions === undefined) {
    return null;
  }
  if (sessions.node !== undefined) {
    const node = readStoredSession(sessions.node);
    return parseImportedNodeGraph(isRecord(node) ? node.graph : undefined);
  }
  const { multiple } = sessions;
  if (multiple === undefined) {
    return null;
  }
  if (!(isRecord(multiple) && Array.isArray(multiple.channels))) {
    throw new Error("Invalid Multiple session");
  }
  return parseImportedNodeGraph(
    buildNodeGraphFromMultipleRecord(
      multiple,
      createKeptRadioTest(
        [...importData.radios, ...radiosCollection.state.values()],
        sessionRadiosCollection.state.values()
      )
    )
  );
}

function readImportedMasterVolume(
  importData: DatabaseExport
): number | undefined {
  const session = importData.sessions?.node ?? importData.sessions?.multiple;
  if (session === undefined) {
    return undefined;
  }
  const value = isRecord(session) ? session.masterVolume : undefined;
  if (value === undefined) {
    return 1;
  }
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  ) {
    throw new Error(
      "Invalid Node master volume: expected a number from 0 to 1"
    );
  }
  return value;
}

function applyImportedMasterVolume(): Promise<void> {
  return Promise.all([
    import("@/lib/mode-lifecycle-requests"),
    import("@/lib/node-playback"),
  ])
    .then(([{ modeLifecycleRequests }, { getNodePlayback }]) => {
      const { currentMode, phase } =
        modeLifecycleRequests.getTransitionSnapshot();
      if (currentMode === "node" && phase === "active") {
        getNodePlayback().masterVolumeChanged();
      }
    })
    .catch(reportFailureOf("applyImportedVolume"));
}

async function applyImportedChanges(
  graph: NodeGraph | null,
  writeData: () => void,
  masterVolume?: number
): Promise<void> {
  const transaction = createTransaction({
    mutationFn: async ({ transaction: pending }) => {
      const collections = [
        radiosCollection,
        settingsCollection,
        sessionRadiosCollection,
        playbackSessionsCollection,
        foundSongsCollection,
      ] as const;
      const attempted: (typeof collections)[number][] = [];
      try {
        for (const collection of collections) {
          attempted.push(collection);
          // oxlint-disable-next-line no-await-in-loop -- Those before the one that fails are put back.
          await collection.utils.acceptMutations(pending);
        }
      } catch (error) {
        const restore = {
          mutations: pending.mutations.map((mutation) => ({
            ...mutation,
            changes: mutation.original,
            modified: mutation.original,
            original: mutation.modified,
            type:
              mutation.type === "insert"
                ? ("delete" as const)
                : ("update" as const),
          })),
        };
        const failures = [error];
        for (const collection of attempted.toReversed()) {
          try {
            // oxlint-disable-next-line no-await-in-loop -- Back in the opposite order.
            await collection.utils.acceptMutations(restore);
          } catch (restoreError) {
            failures.push(restoreError);
          }
        }
        throw failures.length === 1
          ? error
          : new AggregateError(
              failures,
              "Import failed and could not restore storage"
            );
      }
    },
  });
  let written: NodeGraph | null = null;
  try {
    transaction.mutate(() => {
      writeData();
      written = graph
        ? writeNodeSessionGraph(graph, masterVolume, { replaceReadOnly: true })
        : null;
    });
  } catch (error) {
    transaction.rollback();
    throw error;
  }
  await transaction.when("settled");
  const importedGraph = written;
  if (importedGraph) {
    if (nodeStore.state.readOnlyVersion === null) {
      commitNodeGraph(() => importedGraph, nodeStore, "snapshot");
    } else {
      loadNodeGraph(importedGraph);
    }
    void applyImportedMasterVolume();
  }
}

function prepareImportedSettings(importData: DatabaseExport) {
  const existing = getSettings();
  const player = normalizeImportedSettings(importData.settings.player);
  return settingsCollection.validateData(
    {
      ...existing,
      id: SETTINGS_ID,
      player: {
        mode: normalizePlayerMode(player.mode ?? existing?.player.mode),
        restoreStateOnLoad:
          player.restoreStateOnLoad ??
          existing?.player.restoreStateOnLoad ??
          true,
      },
    },
    "insert"
  );
}

function applyImportedSettings(
  settings: ReturnType<typeof prepareImportedSettings>
) {
  if (getSettings()) {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      draft.player = settings.player;
    });
  } else {
    settingsCollection.insert(settings);
  }
}

function prepareImportedRadio(
  radio: Radio,
  id: string,
  enabled: boolean,
  order: number
): RadioRecord {
  return radiosCollection.validateData(
    {
      countryTitle: undefined,
      description: radio.description,
      enabled,
      id,
      logoUrl: radio.logoUrl,
      metadataConfig: radio.metadataConfig,
      name: radio.name,
      order,
      placeTitle: undefined,
      platformMetadata: radio.platformMetadata,
      streamFormat: radio.streamFormat,
      streamUrl: radio.streamUrl,
      websiteUrl: radio.websiteUrl,
    },
    "insert"
  );
}

function hasRadioImportChanges(
  existing: RadioRecord,
  imported: Radio
): boolean {
  return (
    existing.streamUrl !== imported.streamUrl ||
    (imported.streamFormat !== undefined &&
      existing.streamFormat !== imported.streamFormat) ||
    existing.logoUrl !== imported.logoUrl ||
    existing.description !== imported.description ||
    existing.websiteUrl !== imported.websiteUrl ||
    (imported.metadataConfig !== undefined &&
      JSON.stringify(existing.metadataConfig) !==
        JSON.stringify(imported.metadataConfig))
  );
}

function checkImportedRadioIds(
  radios: RadioRecord[],
  existingIds: string[] = []
): void {
  const ids = new Set(existingIds);
  for (const radio of radios) {
    if (ids.has(radio.id)) {
      throw new Error("Duplicate radio IDs");
    }
    ids.add(radio.id);
  }
}

function getExportVersion(
  data: Pick<
    DatabaseExport,
    "missingNamModels" | "namModels" | "sessions" | "settings"
  >
): number {
  const hasNodeData =
    data.sessions !== undefined ||
    data.namModels !== undefined ||
    data.missingNamModels !== undefined ||
    data.settings.player.mode === "node";
  return hasNodeData ? EXPORT_VERSION : LIBRARY_EXPORT_VERSION;
}

function exportSessions(): DatabaseExport["sessions"] {
  const session = playbackSessionsCollection.state.get("node");
  return session?.graph
    ? { node: { graph: session.graph, masterVolume: session.masterVolume } }
    : undefined;
}

export const createDatabaseExport = async (): Promise<DatabaseExport> => {
  flushPlaybackSessionWrites();
  const radios = Array.from(radiosCollection.state.values());
  const settings = getSettings();
  const graph = playbackSessionsCollection.state.get("node")?.graph ?? null;
  const sessions = exportSessions();
  const namModels = await exportNamModels(graph);
  const foundSongs = getFoundSongs();
  const backup: Omit<DatabaseExport, "version"> = {
    exportDate: new Date().toISOString(),
    ...(foundSongs.length > 0 ? { foundSongs } : {}),
    missingNamModels: namModels.missing,
    namModels: namModels.models,
    radios,
    sessions,
    settings: settings || { id: SETTINGS_ID, player: { mode: "single" } },
  };
  return { ...backup, version: getExportVersion(backup) };
};

export const backupText = (backup: DatabaseExport): string =>
  JSON.stringify(
    backup,
    (key, value) => forOlderReleases(key, withBalanceMark(key, value)),
    2
  );

export const exportDatabase = async (): Promise<void> => {
  if (typeof window === "undefined") {
    throw new Error("Export can only be used in browser environment");
  }

  try {
    const backup = await createDatabaseExport();
    const jsonString = backupText(backup);
    const blob = new Blob([jsonString], { type: "application/json" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = `radioproxy-config-${new Date().toISOString().split("T")[0]}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    getBrowserStorage("localStorage")?.setItem(
      STORAGE_KEY_LAST_EXPORT,
      new Date().toISOString()
    );
    const missing = backup.missingNamModels?.length ?? 0;
    if (missing > 0) {
      toast.warning(
        missing === 1
          ? "Backup downloaded without 1 NAM model missing on this device"
          : `Backup downloaded without ${missing} NAM models missing on this device`
      );
    } else {
      toast.success("Backup downloaded");
    }
  } catch (error) {
    captureError(error, { operation: "exportBackup", surface: "ui" });
    toast.error("Couldn't download backup");
  }
};

export const generateShareUrl = (): string => {
  if (typeof window === "undefined") {
    throw new Error(
      "Share URL generation can only be used in browser environment"
    );
  }

  try {
    const radios = Array.from(radiosCollection.state.values());
    const settings = getSettings();

    const link: Omit<DatabaseExport, "version"> = {
      exportDate: new Date().toISOString(),
      radios,
      settings: settings || { id: SETTINGS_ID, player: { mode: "single" } },
    };
    const exportData: DatabaseExport = {
      ...link,
      version: getExportVersion(link),
    };

    const jsonString = JSON.stringify(exportData);
    const base64 = LZString.compressToBase64(jsonString);

    const baseUrl = window.location.origin;
    const importUrl = new URL("/import", baseUrl);
    importUrl.hash = `#data=${encodeURIComponent(base64)}`;

    return importUrl.toString();
  } catch (error) {
    throw new Error("Failed to generate share URL", { cause: error });
  }
};

export const copyShareUrlToClipboard = async (): Promise<void> => {
  if (typeof window === "undefined") {
    throw new Error(
      "Clipboard operations can only be used in browser environment"
    );
  }

  try {
    const shareUrl = generateShareUrl();
    await navigator.clipboard.writeText(shareUrl);
    toast.success("Share link copied");
  } catch (error) {
    captureError(error, { operation: "copyShareLink", surface: "ui" });
    toast.error("Couldn't copy share link");
  }
};

type ImportSource = "backup" | "share-link";

export const parseImportData = (
  dataString: string,
  source: ImportSource = "backup"
): DatabaseExport => {
  try {
    const data: unknown = JSON.parse(dataString, readNewerSource);
    return validateImportData(
      source === "share-link" && isRecord(data)
        ? {
            ...data,
            foundSongs: undefined,
            missingNamModels: undefined,
            namModels: undefined,
            sessions: undefined,
          }
        : data
    );
  } catch (error) {
    throw new Error("Invalid JSON format", { cause: error });
  }
};

function checkImportedRadio(radio: unknown): asserts radio is Radio {
  if (!isRecord(radio)) {
    throw new Error("Invalid radio data");
  }
  const { id } = radio;
  radiosCollection.validateData(
    { ...radio, id: typeof id === "number" ? String(id) : id || "" },
    "insert"
  );
}

function readImportedSessions(sessions: unknown): DatabaseExport["sessions"] {
  if (sessions === undefined) {
    return undefined;
  }
  if (!isRecord(sessions)) {
    throw new Error("Invalid sessions data");
  }
  const { multiple, node } = sessions;
  if (node !== undefined && !isRecord(node)) {
    throw new Error("Invalid Node session");
  }
  return { multiple, node };
}

export const validateImportData = (data: unknown): DatabaseExport => {
  if (!isRecord(data)) {
    throw new Error("Invalid data format");
  }

  const { exportDate, foundSongs, sessions, settings, version } = data;

  if (typeof version !== "number") {
    throw new Error("Missing or invalid version");
  }

  if (version > EXPORT_VERSION) {
    throw new Error(
      "Incompatible version - this export is from a newer version"
    );
  }

  if (!Array.isArray(data.radios)) {
    throw new Error("Invalid radios data");
  }

  if (!isRecord(settings)) {
    throw new Error("Invalid settings data");
  }

  const stations: readonly unknown[] = data.radios;
  const radios = stations.map((radio): Radio => {
    checkImportedRadio(radio);
    return radio;
  });
  const player = normalizeImportedSettings(settings.player);

  const importData: DatabaseExport = {
    exportDate: typeof exportDate === "string" ? exportDate : "",
    radios,
    sessions: readImportedSessions(sessions),
    settings: { player },
    version,
  };
  if (foundSongs !== undefined) {
    importData.foundSongs = readFoundSongs(foundSongs);
  }
  const graph = readImportedNodePatch(importData);
  importData.missingNamModels = validateMissingNamModels(
    data.missingNamModels,
    graph
  );
  importData.namModels = validateNamModelBackup(
    data.namModels,
    graph,
    importData.missingNamModels
  );
  readImportedMasterVolume(importData);
  return importData;
};

export const importFromUrl = (url: string): DatabaseExport => {
  try {
    const urlObj = new URL(url);
    const fragment = urlObj.hash;

    if (!fragment.startsWith("#data=")) {
      throw new Error("Invalid share URL format");
    }

    const base64Data = decodeURIComponent(fragment.slice(DATA_FRAGMENT_LENGTH));
    const jsonString = LZString.decompressFromBase64(base64Data);

    if (!jsonString) {
      throw new Error("Failed to decompress data");
    }

    return parseImportData(jsonString, "share-link");
  } catch (error) {
    throw new Error("Failed to import from URL", { cause: error });
  }
};

export const importFromFile = async (file: File): Promise<DatabaseExport> => {
  let content: string;
  try {
    content = await file.text();
  } catch {
    throw new Error("Failed to read file");
  }
  return parseImportData(content);
};

export const previewImportChanges = (
  importData: DatabaseExport
): ImportPreview => {
  const existingRadios = Array.from(radiosCollection.state.values());
  const existingSettings = getSettings();

  const existingRadiosMap = new Map(
    existingRadios.map((radio) => [radio.name, radio])
  );

  let newRadios = 0;
  let updatedRadios = 0;
  let unchangedRadios = 0;

  for (const importedRadio of importData.radios) {
    const existing = existingRadiosMap.get(importedRadio.name);

    if (existing) {
      if (hasRadioImportChanges(existing, importedRadio)) {
        updatedRadios += 1;
      } else {
        unchangedRadios += 1;
      }
    } else {
      newRadios += 1;
    }
  }

  const settingsChanged =
    existingSettings !== undefined &&
    JSON.stringify(existingSettings) !== JSON.stringify(importData.settings);
  const masterVolume = readImportedMasterVolume(importData);
  const storedGraph = playbackSessionsCollection.state.get("node")?.graph;
  const newSongs = newSongsIn(importData.foundSongs ?? []).length;

  return {
    newRadios,
    ...(newSongs > 0 ? { newSongs } : {}),
    nodePatch:
      masterVolume === undefined
        ? undefined
        : {
            masterVolume,
            replacesNewerVersion:
              storedGraph !== undefined &&
              migrateNodeGraph(storedGraph).status === "read-only",
          },
    settingsChanged,
    unchangedRadios,
    updatedRadios,
  };
};

const applyReplacement = async (importData: DatabaseExport): Promise<void> => {
  try {
    const validated = validateImportData(importData);
    const graph = readImportedNodePatch(validated);
    const masterVolume = readImportedMasterVolume(validated);
    const settings = prepareImportedSettings(validated);
    const radios = validated.radios.map((radio) =>
      prepareImportedRadio(
        radio,
        radio.id ? String(radio.id) : generateId(),
        radio.enabled ?? true,
        radio.order ?? 0
      )
    );
    checkImportedRadioIds(radios);
    if (graph) {
      prepareNodeSessionGraph(graph, masterVolume);
    }

    await applyImportedChanges(
      graph,
      () => {
        const importedIds = new Set(radios.map((radio) => radio.id));
        for (const radio of Array.from(radiosCollection.state.values())) {
          if (!importedIds.has(radio.id)) {
            radiosCollection.delete(radio.id);
          }
        }
        for (const radio of radios) {
          if (radiosCollection.state.has(radio.id)) {
            radiosCollection.update(radio.id, (draft) => {
              Object.assign(draft, radio);
            });
          } else {
            radiosCollection.insert(radio);
          }
        }
        applyImportedSettings(settings);
        if (validated.foundSongs) {
          importFoundSongs(validated.foundSongs, "replace");
        }
      },
      masterVolume
    );

    toast.success(`Imported ${importData.radios.length} stations`);
  } catch (error) {
    captureError(error, { operation: "replaceWithBackup", surface: "ui" });
    toast.error(whyNotSaved(error, "Couldn't import"));
    throw error;
  }
};

function remapMergedStationIds(
  graph: NodeGraph,
  ids: ReadonlyMap<string, string>
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node): GraphNode => {
    const radio = isRadioSourceNode(node) ? node.data.radio : null;
    const id = radio?.id === undefined ? undefined : String(radio.id);
    const merged = id === undefined ? undefined : ids.get(id);
    if (!(radio && merged) || merged === id) {
      return node;
    }
    changed = true;
    return withNodeData(node, { radio: { ...radio, id: merged } });
  });
  return changed ? { ...graph, nodes } : graph;
}

function prepareMergedRadio(local: RadioRecord, imported: Radio): RadioRecord {
  return radiosCollection.validateData(
    {
      ...local,
      description: imported.description,
      logoUrl: imported.logoUrl,
      ...(imported.metadataConfig === undefined
        ? {}
        : { metadataConfig: imported.metadataConfig }),
      ...(imported.streamFormat === undefined
        ? {}
        : { streamFormat: imported.streamFormat }),
      streamUrl: imported.streamUrl,
      websiteUrl: imported.websiteUrl,
    },
    "insert"
  );
}

const applyMerge = async (importData: DatabaseExport): Promise<void> => {
  try {
    const validated = validateImportData(importData);
    const graph = readImportedNodePatch(validated);
    const masterVolume = readImportedMasterVolume(validated);
    const settings = prepareImportedSettings(validated);

    const existingRadios = Array.from(radiosCollection.state.values());
    const inserts: RadioRecord[] = [];
    const updates = new Map<string, RadioRecord>();
    const mergedIds = new Map<string, string>();

    const existingRadiosMap = new Map(
      existingRadios.map((radio) => [radio.name, radio])
    );

    let newRadiosCount = 0;
    let updatedRadiosCount = 0;

    for (const importedRadio of validated.radios) {
      const existing = existingRadiosMap.get(importedRadio.name);
      const backupId =
        importedRadio.id === undefined ? undefined : String(importedRadio.id);

      if (existing) {
        if (backupId !== undefined) {
          mergedIds.set(backupId, existing.id);
        }
        if (hasRadioImportChanges(existing, importedRadio)) {
          updates.set(
            existing.id,
            prepareMergedRadio(
              updates.get(existing.id) ?? existing,
              importedRadio
            )
          );
          updatedRadiosCount += 1;
        }
      } else {
        const maxOrder = Math.max(
          ...existingRadios.map((r) => r.order || 0),
          0
        );
        const id = generateId();
        if (backupId !== undefined) {
          mergedIds.set(backupId, id);
        }
        inserts.push(
          prepareImportedRadio(
            importedRadio,
            id,
            false,
            maxOrder + newRadiosCount + 1
          )
        );
        newRadiosCount += 1;
      }
    }

    checkImportedRadioIds(
      inserts,
      existingRadios.map((radio) => radio.id)
    );
    const mergedGraph = graph && remapMergedStationIds(graph, mergedIds);
    if (mergedGraph) {
      prepareNodeSessionGraph(mergedGraph, masterVolume);
    }
    await applyImportedChanges(
      mergedGraph,
      () => {
        for (const radio of updates.values()) {
          radiosCollection.update(radio.id, (draft) => {
            Object.assign(draft, radio);
          });
        }
        for (const radio of inserts) {
          radiosCollection.insert(radio);
        }
        applyImportedSettings(settings);
        importFoundSongs(validated.foundSongs ?? [], "merge");
      },
      masterVolume
    );

    toast.success(
      `Imported ${newRadiosCount} new (hidden), ${updatedRadiosCount} updated`
    );
  } catch (error) {
    captureError(error, { operation: "mergeBackup", surface: "ui" });
    toast.error(whyNotSaved(error, "Couldn't import"));
    throw error;
  }
};

export const getLastExportDate = (): string | null =>
  getBrowserStorage("localStorage")?.getItem(STORAGE_KEY_LAST_EXPORT) ?? null;

export const hasImportDataInUrl = (): boolean => {
  if (typeof window === "undefined") {
    return false;
  }
  return window.location.hash.startsWith("#data=");
};

async function importWithNamModels(
  importData: DatabaseExport,
  apply: (data: DatabaseExport) => Promise<void>
): Promise<void> {
  let validated: DatabaseExport;
  try {
    validated = validateImportData(importData);
  } catch (error) {
    captureError(error, { operation: "validateBackup", surface: "ui" });
    toast.error("Couldn't import");
    throw error;
  }
  const graph = readImportedNodePatch(validated);
  if (!(graph && hasLocalNamModels(graph))) {
    await apply(validated);
    return;
  }
  let prepared: Awaited<ReturnType<typeof prepareImportedNamModels>>;
  try {
    prepared = await prepareImportedNamModels(
      graph,
      validated.namModels,
      validated.missingNamModels
    );
  } catch (error) {
    captureError(error, { operation: "importNamModels", surface: "ui" });
    toast.error(
      error instanceof Error ? error.message : "Couldn't import NAM models"
    );
    throw error;
  }
  try {
    await apply({
      ...validated,
      missingNamModels: undefined,
      namModels: undefined,
      sessions: {
        ...validated.sessions,
        node: {
          ...validated.sessions?.node,
          balanced: true,
          graph: prepared.graph,
        },
      },
    });
  } catch (error) {
    await prepared.rollback();
    throw error;
  }
  if (validated.missingNamModels) {
    toast.warning(
      "Some NAM models were missing from this backup; their amps load without a model"
    );
  }
}

export const replaceImportedData = (
  importData: DatabaseExport
): Promise<void> => importWithNamModels(importData, applyReplacement);

export const mergeImportedData = (importData: DatabaseExport): Promise<void> =>
  importWithNamModels(importData, applyMerge);

export const autoImportFromUrl = (): DatabaseExport | null => {
  if (typeof window === "undefined") {
    return null;
  }

  if (!hasImportDataInUrl()) {
    return null;
  }

  try {
    const importedData = importFromUrl(window.location.href);

    const url = new URL(window.location.href);
    url.hash = "";
    window.history.replaceState({}, "", url.toString());

    return importedData;
  } catch {
    toast.error("Couldn't read share link");
    return null;
  }
};
