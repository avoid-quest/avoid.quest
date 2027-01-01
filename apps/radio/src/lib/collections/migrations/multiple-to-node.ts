import { isStored } from "@/lib/audio/effects/old-names";
import type { Radio } from "@/lib/audio/playback/types";
import { getBrowserStorage } from "@/lib/browser-storage";
import { isSessionRadio } from "@/lib/collections/session-radios";
import { laneChannelId } from "@/lib/node-graph/identifiers";
import { isRadioSourceNode } from "@/lib/node-graph/schema";
import type { NodeGraph } from "@/lib/node-graph/schema";
import { nodeSessionRecord } from "@/lib/node-graph/session-record";
import { isLocalFileGone } from "@/lib/node-graph/sources";
import { buildStationPatch } from "@/lib/node-graph/templates";
import type { StationSeed } from "@/lib/node-graph/templates";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";
import { reportFirstFailureOf } from "@/lib/report-failure";

import { subscribeToOtherTabStorageWrites } from "../other-tab-writes";
import {
  createDefaultChannel,
  PLAYBACK_SESSIONS_STORAGE_KEY,
} from "../playback-session-schema";
import type { PlaybackSessionRecord } from "../playback-session-schema";
import type { playbackSessionsCollection } from "../playback-sessions";
import type { radiosCollection } from "../radios";
import type { sessionRadiosCollection } from "../session-radios";
import {
  getReplacedPlayerMode,
  getSettings,
  migrateLegacyPlayerMode,
  SETTINGS_STORAGE_KEY,
} from "../settings";
import {
  LEGACY_MULTIPLE_SESSION_ID,
  MULTIPLE_BACKUP_STORAGE_KEY,
  readLegacyRadio,
} from "./legacy-records";
import type { MultipleBackup } from "./legacy-records";
import { readMultipleBackup } from "./node-to-multiple";

type BackupStorage = Pick<Storage, "getItem" | "setItem">;

export type MultipleToNodeCollections = {
  sessions: typeof playbackSessionsCollection;
  radios: typeof radiosCollection;
  sessionRadios: typeof sessionRadiosCollection;
};

function getBackupStorage(): BackupStorage | null {
  return getBrowserStorage("localStorage") ?? null;
}

function clampUnit(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : fallback;
}

export function buildNodeGraphFromMultipleRecord(
  record: unknown,
  isKept: (radio: Radio) => boolean
): NodeGraph {
  const channels =
    isStored(record) && Array.isArray(record.channels)
      ? record.channels.filter(isStored)
      : [];
  const seeds = channels
    .map((channel, index) => ({
      muted: channel.muted === true,
      order: typeof channel.order === "number" ? channel.order : index,
      radio: readLegacyRadio(channel.radio),
      volume: clampUnit(channel.volume, 1),
    }))
    .filter(
      (seed): seed is typeof seed & { radio: Radio } =>
        seed.radio !== null && isKept(seed.radio)
    )
    .toSorted((a, b) => a.order - b.order)
    .map(({ muted, radio, volume }): StationSeed => ({ muted, radio, volume }));
  return buildStationPatch(seeds);
}

export function buildNodeSessionFromMultipleRecord(
  record: unknown,
  isKept: (radio: Radio) => boolean
): PlaybackSessionRecord {
  const masterVolume =
    isStored(record) &&
    typeof record.masterVolume === "number" &&
    Number.isFinite(record.masterVolume)
      ? Math.max(0, record.masterVolume)
      : 1;
  const graph = buildNodeGraphFromMultipleRecord(record, isKept);
  const channels = graph.nodes
    .flatMap((node) =>
      isRadioSourceNode(node) &&
      node.data.radio &&
      node.data.radio.enabled !== false &&
      !isLocalFileGone(node.data.radio)
        ? [
            {
              ...createDefaultChannel(laneChannelId(node.id), "node", 0),
              muted: node.data.muted,
              radio: node.data.radio,
              volume: node.data.volume,
            },
          ]
        : []
    )
    .map((channel, order) => ({ ...channel, order }));
  return nodeSessionRecord(graph, channels, masterVolume);
}

export function createKeptRadioTest(
  saved: Iterable<Pick<Radio, "id">>,
  session: Iterable<Pick<Radio, "id">>
): (radio: Radio) => boolean {
  const savedIds = new Set(Array.from(saved, (radio) => String(radio.id)));
  const sessionIds = new Set(Array.from(session, (radio) => String(radio.id)));
  return (radio) => {
    if (radio.id === undefined) {
      return false;
    }
    const id = String(radio.id);
    return savedIds.has(id) || (isSessionRadio(radio) && sessionIds.has(id));
  };
}

function withoutVirtualFields(record: unknown): unknown {
  return isStored(record)
    ? Object.fromEntries(
        Object.entries(record).filter(([key]) => !key.startsWith("$"))
      )
    : record;
}

function hasReadableBackup(storage: BackupStorage): boolean {
  return readMultipleBackup(storage) !== null;
}

function backupMultipleRecord(
  session: unknown,
  mode: string | null,
  storage: BackupStorage | null
): boolean {
  if (!storage) {
    return false;
  }
  try {
    if (hasReadableBackup(storage)) {
      return true;
    }
    const backup: MultipleBackup = {
      createdAt: Date.now(),
      mode,
      session: withoutVirtualFields(session),
    };
    storage.setItem(MULTIPLE_BACKUP_STORAGE_KEY, JSON.stringify(backup));
    return hasReadableBackup(storage);
  } catch (error) {
    reportFirstFailureOf("backUpMultiple")(error);
    return false;
  }
}

export function migrateMultipleSession(
  collections: MultipleToNodeCollections,
  storage: BackupStorage | null = getBackupStorage()
): void {
  const { sessions } = collections;
  const multiple: unknown = sessions.state.get(LEGACY_MULTIPLE_SESSION_ID);
  if (multiple === undefined) {
    return;
  }
  const mode = getReplacedPlayerMode() ?? getSettings()?.player.mode ?? null;
  if (sessions.state.has("node")) {
    if (storage && !backupMultipleRecord(multiple, mode, storage)) {
      return;
    }
  } else {
    const backedUp = backupMultipleRecord(multiple, mode, storage);
    try {
      const insert = sessions.insert(
        buildNodeSessionFromMultipleRecord(
          multiple,
          createKeptRadioTest(
            collections.radios.state.values(),
            collections.sessionRadios.state.values()
          )
        )
      );
      if (storage && !backedUp) {
        insert.when("settled").then(() => {
          if (sessions.state.get(LEGACY_MULTIPLE_SESSION_ID) === multiple) {
            sessions.delete(LEGACY_MULTIPLE_SESSION_ID);
          }
        }, reportFirstFailureOf("storeMigratedSession"));
        return;
      }
    } catch (error) {
      reportFirstFailureOf("migrateMultiple")(error);
      if (!backedUp) {
        return;
      }
    }
  }
  sessions.delete(LEGACY_MULTIPLE_SESSION_ID);
}

type LegacyWriteListeners = MultipleToNodeCollections & {
  otherTabWrites?: (storageKey: string, listener: () => void) => () => void;
};

export function watchLegacyMultipleWrites({
  otherTabWrites = subscribeToOtherTabStorageWrites,
  ...collections
}: LegacyWriteListeners): () => void {
  const stopSessions = otherTabWrites(PLAYBACK_SESSIONS_STORAGE_KEY, () =>
    migrateMultipleSession(collections)
  );
  const stopSettings = otherTabWrites(SETTINGS_STORAGE_KEY, () => {
    const mode: unknown = getSettings()?.player.mode;
    if (mode !== undefined && normalizePlayerMode(mode) !== mode) {
      migrateLegacyPlayerMode();
    }
  });
  return () => {
    stopSessions();
    stopSettings();
  };
}
