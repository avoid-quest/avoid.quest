import type { PendingMutation } from "@tanstack/react-db";

import { isStored } from "@/lib/audio/effects/old-names";
import type { Radio } from "@/lib/audio/playback/types";

import { normalizeRadio } from "../playback-session-schema";

export const LEGACY_MULTIPLE_SESSION_ID = "multiple";

export const MULTIPLE_BACKUP_STORAGE_KEY = "radio-app-multiple-backup";

export type MultipleBackup = {
  mode: string | null;
  session: unknown;
  createdAt: number;
};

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

type LegacyWritableCollection = {
  id: string;
  state: ReadonlyMap<unknown, unknown>;
  utils: {
    acceptMutations: (transaction: {
      mutations: PendingMutation[];
    }) => Promise<void>;
  };
};

export function writeLegacyRecord(
  collection: LegacyWritableCollection,
  record: LegacyRecord
): Promise<void> {
  const original = collection.state.get(record.id);
  const mutation = {
    collection,
    key: record.id,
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
