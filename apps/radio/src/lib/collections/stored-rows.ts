import type { StorageApi } from "@tanstack/react-db";

import { isStored } from "@/lib/audio/effects/old-names";
import { reportFirstFailureOf } from "@/lib/report-failure";

import { forOlderReleases, readNewerSource } from "./stored-sources";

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

export type RowFormat = {
  read?: (stored: unknown) => unknown;
  repair?: (row: unknown, key: string | number) => unknown;
  write?: (key: string, value: unknown) => unknown;
};

type StoredRow<TRow> = { data: TRow; versionKey: string };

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

export function createRowStorage(
  storage: StorageApi,
  getKey: (row: never) => string | number,
  format: RowFormat = {}
): StorageApi {
  let saved: string | null = null;
  let readable: string | null = null;
  const damaged = new Map<string, StoredRow<never>>();
  let withoutBackup: string | null = null;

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
      reportFirstFailureOf("readSavedRows", { rows: key })(error);
    }
    if (isDamaged) {
      try {
        backUp(key, text);
      } catch (error) {
        reportFirstFailureOf("backUpDamagedRows", { rows: key })(error);
      }
    }
  };

  return {
    getItem: (key) => {
      const text = storage.getItem(key);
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
