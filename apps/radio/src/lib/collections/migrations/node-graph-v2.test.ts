import { describe, expect, mock, spyOn, test } from "bun:test";

import { z } from "zod";

import { NODE_GRAPH_VERSION, nodeGraphSchema } from "@/lib/node-graph/schema";
import { standIn } from "@/lib/test-values";

import type { playbackSessionsCollection } from "../playback-sessions";
import {
  migrateNodeGraphSession,
  NODE_GRAPH_BACKUP_STORAGE_KEY,
} from "./node-graph-v2";

/** A v1 patch this release cannot read: its node list is not a list. */
const unreadable = { edges: [], nodes: "garbage", version: 1 };

function createSessions(graph: unknown) {
  const record: { graph?: unknown; id: string } = { graph, id: "node" };
  const update = mock(
    (_id: string, updater: (draft: typeof record) => void) => {
      updater(record);
    }
  );
  const sessions = standIn<typeof playbackSessionsCollection>({
    state: new Map([["node", record]]),
    update,
  });
  return { record, sessions, update };
}

function createMemoryStorage() {
  const state = new Map<string, string>();
  return {
    getItem: (key: string) => state.get(key) ?? null,
    setItem: (key: string, value: string) => {
      state.set(key, value);
    },
  };
}

const backupsSchema = z.array(
  z.object({ createdAt: z.number(), error: z.string(), graph: z.unknown() })
);

function readBackups(storage: { getItem: (key: string) => string | null }) {
  return backupsSchema.parse(
    JSON.parse(storage.getItem(NODE_GRAPH_BACKUP_STORAGE_KEY) ?? "[]")
  );
}

describe("migrateNodeGraphSession", () => {
  test("normalizes an existing v2 session before collection updates, once", () => {
    const graph = {
      edges: [
        {
          depth: 5,
          id: "modulation",
          source: "macro",
          sourceHandle: "out:control:main",
          target: "pan",
          targetHandle: "in:control:parameter",
        },
      ],
      nodes: [
        { id: "macro", position: { x: 0, y: 0 }, type: "macro" },
        { data: {}, id: "pan", position: { x: 0, y: 0 }, type: "pan" },
        { id: "speakers", position: { x: 0, y: 0 }, type: "speakers" },
      ],
      version: 2,
    };
    const { record, sessions, update } = createSessions(graph);
    const storage = createMemoryStorage();
    migrateNodeGraphSession(sessions, storage);
    const normalized = nodeGraphSchema.parse(record.graph);
    expect(normalized.edges[0]?.depth).toBe(1);
    expect(normalized.nodes[0]?.data).toMatchObject({
      enabled: true,
      value: 0.5,
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(readBackups(storage)).toEqual([]);
    expect(graph.edges[0].depth).toBe(5);
    migrateNodeGraphSession(sessions, storage);
    expect(update).toHaveBeenCalledTimes(1);
  });

  test("leaves future-version sessions untouched", () => {
    const graph = {
      edges: [],
      nodes: [],
      version: NODE_GRAPH_VERSION + 1,
    };
    const { record, sessions, update } = createSessions(graph);
    migrateNodeGraphSession(sessions, createMemoryStorage());
    expect(record.graph).toBe(graph);
    expect(update).not.toHaveBeenCalled();
  });

  test("backs up an unreadable patch before dropping it", () => {
    const { record, sessions } = createSessions(unreadable);
    const storage = createMemoryStorage();
    const earlier = { createdAt: 1, error: "earlier", graph: { version: 1 } };
    storage.setItem(NODE_GRAPH_BACKUP_STORAGE_KEY, JSON.stringify([earlier]));

    migrateNodeGraphSession(sessions, storage);

    expect(record.graph).toBeUndefined();
    const backups = readBackups(storage);
    expect(backups[0]).toEqual(earlier);
    expect(backups[1]?.graph).toEqual(unreadable);
    expect(backups[1]?.error).toBeString();
  });

  test("keeps an unreadable patch when its backup cannot be stored", () => {
    const { record, sessions, update } = createSessions(unreadable);
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);

    try {
      migrateNodeGraphSession(sessions, {
        getItem: () => null,
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
      });
    } finally {
      warn.mockRestore();
    }

    expect(update).not.toHaveBeenCalled();
    expect(record.graph).toEqual(unreadable);
  });
});
