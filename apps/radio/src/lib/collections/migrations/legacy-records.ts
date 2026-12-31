/**
 * Legacy Records
 *
 * Multiple is gone, so the schemas no longer list the `"multiple"` session
 * id, its channel role or its player mode. A record another release stored
 * with them still loads, because stored records load unvalidated, and the
 * migrations read and delete it by the retired key below.
 *
 * Writing such a record goes the same way a load does: through the
 * collection's sync, so the schema is not consulted and the record reaches
 * storage exactly as given. The reverse migration writes records for an
 * older release like this, and tests seed the records an older release left.
 */

import type { PendingMutation } from "@tanstack/react-db";

import { isStored } from "@/lib/audio/effects/old-names";
import type { Radio } from "@/lib/audio/playback/types";

import { normalizeRadio } from "../playback-session-schema";

/** The retired session id, to read and delete a stored record by; nothing inserts under it. */
export const LEGACY_MULTIPLE_SESSION_ID = "multiple";

/** localStorage key holding the pre-migration Multiple record, written once. */
export const MULTIPLE_BACKUP_STORAGE_KEY = "radio-app-multiple-backup";

export type MultipleBackup = {
  /** The player mode stored before the migration rewrote it. */
  mode: string | null;
  /** The `"multiple"` session record exactly as it was stored. */
  session: unknown;
  createdAt: number;
};

/**
 * A channel radio as the session schema accepts it, or null when it is not a
 * playable station. A snapshot from an older release can hold a field the
 * schema now rejects (a retired metadata kind, say); the station then keeps
 * its id, name and stream, so the insert cannot fail on it.
 */
export function readLegacyRadio(value: unknown): Radio | null {
  if (!(
    isStored(value) &&
    typeof value.name === "string" &&
    typeof value.streamUrl === "string"
  )) {
    return null;
  }
  const radio = normalizeRadio(value);
  if (radio) {
    return radio;
  }
  const id =
    typeof value.id === "string" || typeof value.id === "number"
      ? value.id
      : undefined;
  return {
    ...(id === undefined ? {} : { id }),
    name: value.name,
    streamUrl: value.streamUrl,
  };
}

type LegacyRecord = { id: string } & Record<string, unknown>;

/** A local-storage collection, whose sync can take unvalidated writes. */
type LegacyWritableCollection = {
  id: string;
  state: ReadonlyMap<unknown, unknown>;
  utils: {
    acceptMutations: (transaction: {
      mutations: PendingMutation[];
    }) => Promise<void>;
  };
};

/**
 * Inserts `record`, or replaces the record stored under its id, without
 * validating it. For records the current schemas reject; everything else
 * goes through `insert` and `update`.
 *
 * Like any synced write, it lands once the collection's pending mutations
 * have persisted, and a delete of the same key must have persisted first.
 */
export function writeLegacyRecord(
  collection: LegacyWritableCollection,
  record: LegacyRecord
): Promise<void> {
  const original = collection.state.get(record.id);
  const mutation = {
    collection,
    key: record.id,
    // A record read back from the collection carries virtual `$` fields.
    modified: Object.fromEntries(
      Object.entries(record).filter(([key]) => !key.startsWith("$"))
    ),
    original: original ?? {},
    type: original === undefined ? "insert" : "update",
  };
  return collection.utils.acceptMutations({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- acceptMutations reads only these fields, and only a transaction makes a whole PendingMutation
    mutations: [mutation as unknown as PendingMutation],
  });
}
