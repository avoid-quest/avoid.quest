import { captureError } from "@avoid.quest/error";
import type { StorageApi } from "@tanstack/react-db";

import { isStored } from "@/lib/audio/effects/old-names";

import { forOlderReleases, readNewerSource } from "./stored-sources";

/**
 * Keeps damaged text beside `key`, once, and throws if it can't be saved. It
 * takes the place of a backup only where `isSpare` says that nobody needs that.
 */
export function preserveCorruptData(
  storage: StorageApi,
  key: string,
  text: string,
  isSpare: (backup: string) => boolean = () => false
): void {
  let backupKey = `${key}:corrupt`;
  let kept = storage.getItem(backupKey);
  for (
    let next = 2;
    kept !== null && kept !== text && !isSpare(kept);
    next += 1
  ) {
    backupKey = `${key}:corrupt:${next}`;
    kept = storage.getItem(backupKey);
  }
  if (kept !== text) {
    storage.setItem(backupKey, text);
  }
}

/** Removes all that `preserveCorruptData` kept beside `key`. */
export function removeCorruptData(
  storage: Pick<StorageApi, "getItem" | "removeItem">,
  key: string
): void {
  let backupKey = `${key}:corrupt`;
  for (let next = 2; storage.getItem(backupKey) !== null; next += 1) {
    storage.removeItem(backupKey);
    backupKey = `${key}:corrupt:${next}`;
  }
}

/** How a collection's rows are saved, where that isn't how the app has them. */
export type RowFormat = {
  /** Turns what any release saved into this release's rows. */
  read?: (stored: unknown) => unknown;
  /** A good row in place of a damaged one, or undefined for one that is good. */
  repair?: (row: unknown, key: string | number) => unknown;
  /** A `JSON.stringify` replacer for what an older release reads differently. */
  write?: (key: string, value: unknown) => unknown;
};

type StoredRow<TRow> = { data: TRow; versionKey: string };

/**
 * The good rows of a saved collection, each under its own key. The page carries
 * this function as text too (first-screen.tsx), so it uses only its arguments.
 */
export function readRows<TRow>(
  stored: unknown,
  getKey: (row: TRow) => string | number
): { isDamaged: boolean; rows: Record<string, StoredRow<TRow>> } {
  if (stored === null || typeof stored !== "object" || Array.isArray(stored)) {
    throw new TypeError("Saved rows have to be an object");
  }
  const entries: readonly unknown[] = Object.values(stored);
  const rows: Record<string, StoredRow<TRow>> = {};
  for (const entry of entries) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- only `getKey` can say whether it is a TRow, and what that returns is checked
    const row = entry as StoredRow<TRow> | null;
    if (
      !row?.data ||
      typeof row.data !== "object" ||
      typeof row.versionKey !== "string"
    ) {
      continue;
    }
    const key: unknown = getKey(row.data);
    if (typeof key === "string" || typeof key === "number") {
      rows[`${typeof key === "number" ? "n" : "s"}:${key}`] = row;
    }
  }
  return { isDamaged: Object.keys(rows).length < entries.length, rows };
}

/**
 * `storage` as a collection reads it, whichever release saved the rows.
 *
 * TanStack DB refuses a whole collection when one row is damaged or filed
 * under another key than its own, and then the app can't open. So a collection
 * gets the good rows, and nothing is written over damaged text before it has a
 * backup. A repaired row is saved as it was until this page changes it, as a
 * newer release in another tab may read what this one can't. Text that is gone
 * or can't be read at all leaves the rows from before, and the next save writes
 * them all again.
 */
export function createRowStorage(
  storage: StorageApi,
  getKey: (row: never) => string | number,
  format: RowFormat = {}
): StorageApi {
  let saved: string | null = null;
  let readable: string | null = null;
  const damaged = new Map<string, StoredRow<never>>();
  let withoutBackup: string | null = null;

  /** Only values in it were damaged: the collection still has all its rows. */
  const hasAllRows = (backup: string) => {
    try {
      return !readRows(JSON.parse(backup), getKey).isDamaged;
    } catch {
      return false;
    }
  };
  const backUp = (key: string, text: string) => {
    withoutBackup = text;
    preserveCorruptData(storage, key, text, hasAllRows);
    withoutBackup = null;
  };

  const read = (key: string, text: string) => {
    let isDamaged = true;
    try {
      const stored: unknown = JSON.parse(text, readNewerSource);
      const { rows, ...result } = readRows(
        format.read?.(stored) ?? stored,
        getKey
      );
      const good: Record<string, unknown> = { ...rows };
      damaged.clear();
      for (const [name, row] of Object.entries(rows)) {
        const data = format.repair?.(row.data, getKey(row.data));
        if (data !== undefined) {
          damaged.set(name, row);
          good[name] = { ...row, data };
        }
      }
      isDamaged = result.isDamaged || damaged.size > 0;
      readable = JSON.stringify(good);
    } catch (error) {
      captureError(error, {
        operation: "readSavedRows",
        surface: "ui",
        tags: { rows: key },
      });
    }
    if (isDamaged) {
      try {
        backUp(key, text);
      } catch (error) {
        captureError(error, {
          operation: "backUpDamagedRows",
          surface: "ui",
          tags: { rows: key },
        });
      }
    }
  };

  return {
    getItem: (key) => {
      const text = storage.getItem(key);
      // Every write reads first, and mostly finds this tab's own last write.
      if (text !== saved) {
        saved = text;
        if (text) {
          read(key, text);
        }
      }
      return readable;
    },
    removeItem: (key) => {
      storage.removeItem(key);
      saved = null;
      readable = null;
    },
    setItem: (key, value) => {
      if (withoutBackup !== null) {
        backUp(key, withoutBackup);
      }
      const rows: unknown = JSON.parse(value);
      for (const [name, row] of damaged) {
        if (
          isStored(rows) &&
          isStored(rows[name]) &&
          rows[name].versionKey === row.versionKey
        ) {
          rows[name] = row;
        }
      }
      const text = JSON.stringify(rows, (name, entry) =>
        forOlderReleases(name, format.write?.(name, entry) ?? entry)
      );
      storage.setItem(key, text);
      saved = text;
      readable = value;
    },
  };
}
