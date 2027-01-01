import { getBrowserStorage } from "@/lib/browser-storage";
import { migrateNodeGraph, NODE_GRAPH_VERSION } from "@/lib/node-graph/schema";
import { reportFirstFailureOf } from "@/lib/report-failure";

import type { playbackSessionsCollection } from "../playback-sessions";

export const NODE_GRAPH_BACKUP_STORAGE_KEY = "radio-app-node-graph-backup";

export type NodeGraphBackup = {
  createdAt: number;
  error: string;
  graph: unknown;
};

type BackupStorage = Pick<Storage, "getItem" | "setItem">;

function getBackupStorage(): BackupStorage | null {
  return getBrowserStorage("localStorage") ?? null;
}

function storedVersion(graph: unknown): number | null {
  if (typeof graph !== "object" || graph === null || !("version" in graph)) {
    return null;
  }
  return typeof graph.version === "number" ? graph.version : null;
}

function readBackups(storage: BackupStorage): unknown[] {
  try {
    const parsed: unknown = JSON.parse(
      storage.getItem(NODE_GRAPH_BACKUP_STORAGE_KEY) ?? "[]"
    );
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function backupUnreadableGraph(
  graph: unknown,
  error: string,
  storage: BackupStorage | null
): boolean {
  if (!storage) {
    return true;
  }
  try {
    const backup: NodeGraphBackup = { createdAt: Date.now(), error, graph };
    const serialized = JSON.stringify(backup);
    storage.setItem(
      NODE_GRAPH_BACKUP_STORAGE_KEY,
      JSON.stringify([...readBackups(storage), backup])
    );
    return readBackups(storage).some(
      (entry) => JSON.stringify(entry) === serialized
    );
  } catch (backupError) {
    reportFirstFailureOf("backUpPatch")(backupError);
    return false;
  }
}

export function migrateNodeGraphSession(
  sessions: typeof playbackSessionsCollection,
  storage: BackupStorage | null = getBackupStorage()
): void {
  const stored: unknown = sessions.state.get("node")?.graph;
  const version = storedVersion(stored);
  if (stored === undefined) {
    return;
  }
  const migration = migrateNodeGraph(stored);
  if (migration.status === "read-only") {
    return;
  }
  if (
    migration.status === "ok" &&
    version === NODE_GRAPH_VERSION &&
    JSON.stringify(stored) === JSON.stringify(migration.graph)
  ) {
    return;
  }
  if (
    migration.status === "invalid" &&
    !backupUnreadableGraph(stored, migration.error, storage)
  ) {
    return;
  }
  try {
    sessions.update("node", (draft) => {
      if (migration.status === "ok") {
        draft.graph = migration.graph;
      } else {
        draft.graph = undefined;
      }
    });
  } catch (error) {
    reportFirstFailureOf("upgradePatch")(error);
  }
}
