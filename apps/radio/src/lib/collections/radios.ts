import {
  createCollection,
  createTransaction,
  deepEquals,
  localStorageCollectionOptions,
} from "@tanstack/react-db";
import { z } from "zod";

import { reportFirstFailureOf } from "@/lib/report-failure";

import type { Radio } from "../audio";
import { radios as defaultRadios } from "../const";
import { radioMetadataConfigSchema } from "../metadata/schema";
import { generateId } from "../types";
import { createMemoryFallbackStorage } from "./memory-fallback-storage";
import { platformMetadataSchema } from "./schemas";
import { preserveCorruptData } from "./stored-rows";

const RADIOS_STORAGE_KEY = "radio-app-radios";
const DISMISSED_RADIOS_KEY = "radio-app-dismissed-radios";

export function getDismissedRadios(): Set<string> {
  const { storage } = radiosStorage;
  const stored = storage?.getItem(DISMISSED_RADIOS_KEY);
  if (!(storage && stored)) {
    return new Set();
  }
  try {
    return new Set(z.array(z.string()).parse(JSON.parse(stored)));
  } catch (error) {
    reportFirstFailureOf("readDismissedRadios")(error);
    try {
      preserveCorruptData(storage, DISMISSED_RADIOS_KEY, stored);
    } catch (backupError) {
      reportFirstFailureOf("backUpDismissedRadios")(backupError);
    }
    return new Set();
  }
}

export function addDismissedRadio(name: string): void {
  const dismissed = getDismissedRadios();
  dismissed.add(name);
  radiosStorage.storage?.setItem(
    DISMISSED_RADIOS_KEY,
    JSON.stringify([...dismissed])
  );
}

export function addDismissedRadios(names: string[]): void {
  const dismissed = getDismissedRadios();
  for (const name of names) {
    dismissed.add(name);
  }
  radiosStorage.storage?.setItem(
    DISMISSED_RADIOS_KEY,
    JSON.stringify([...dismissed])
  );
}

export function removeDismissedRadio(name: string): void {
  const dismissed = getDismissedRadios();
  dismissed.delete(name);
  radiosStorage.storage?.setItem(
    DISMISSED_RADIOS_KEY,
    JSON.stringify([...dismissed])
  );
}

const radioSchema = z.object({
  countryTitle: z.string().optional(),
  description: z.string().optional(),
  enabled: z.boolean().default(true),
  id: z.string(),
  isSystem: z.boolean().default(false),
  logoUrl: z.string().optional(),
  metadataConfig: radioMetadataConfigSchema.optional(),
  name: z.string(),
  order: z.number().default(0),
  placeTitle: z.string().optional(),
  platformMetadata: platformMetadataSchema,
  streamFormat: z.enum(["hls", "progressive"]).optional(),
  streamUrl: z.string(),
  websiteUrl: z.string().optional(),
});

export type RadioRecord = z.infer<typeof radioSchema>;

const getRadioKey = (radio: RadioRecord) => radio.id;
const radiosStorage = createMemoryFallbackStorage(getRadioKey);

const radiosCollectionOptions = localStorageCollectionOptions({
  gcTime: 0,
  getKey: getRadioKey,
  id: "radios",
  schema: radioSchema,
  startSync: true,
  storage: radiosStorage.rows,
  storageEventApi: radiosStorage.storageEventApi,
  storageKey: RADIOS_STORAGE_KEY,
});
radiosCollectionOptions.sync.getSyncMetadata = () => ({
  storageKey: RADIOS_STORAGE_KEY,
  storageType: "custom",
});

export const radiosCollection = createCollection(radiosCollectionOptions);

export type SyncChanges = {
  updates: { existing: RadioRecord; incoming: Radio }[];
  additions: Radio[];
  deletions: RadioRecord[];
};

function hasRadioChanged(existing: RadioRecord, incoming: Radio): boolean {
  return (
    existing.streamUrl !== incoming.streamUrl ||
    existing.streamFormat !== incoming.streamFormat ||
    existing.logoUrl !== incoming.logoUrl ||
    existing.description !== incoming.description ||
    existing.websiteUrl !== incoming.websiteUrl ||
    !deepEquals(existing.metadataConfig, incoming.metadataConfig)
  );
}

export function getSyncChanges(): SyncChanges {
  const existing = [...radiosCollection.state.values()];
  const existingByName = new Map<string, RadioRecord>();

  for (const radio of existing) {
    existingByName.set(radio.name, radio);
  }

  const defaultNames = new Set(defaultRadios.map((r) => r.name));

  const updates: SyncChanges["updates"] = [];
  const additions: SyncChanges["additions"] = [];

  const deletions = existing.filter(
    (radio) => radio.isSystem && !defaultNames.has(radio.name)
  );

  const dismissed = getDismissedRadios();

  for (const defaultRadio of defaultRadios) {
    const existingRadio = existingByName.get(defaultRadio.name);
    if (existingRadio && hasRadioChanged(existingRadio, defaultRadio)) {
      updates.push({ existing: existingRadio, incoming: defaultRadio });
    }
  }

  const deleted = new Set(deletions);
  const updatedUrls = new Map(
    updates.map(({ existing: radio, incoming }) => [radio, incoming.streamUrl])
  );
  const urls = new Set<string>();
  for (const radio of existing) {
    if (!deleted.has(radio)) {
      urls.add(updatedUrls.get(radio) ?? radio.streamUrl);
    }
  }

  for (const defaultRadio of defaultRadios) {
    if (!(
      existingByName.has(defaultRadio.name) ||
      dismissed.has(defaultRadio.name) ||
      urls.has(defaultRadio.streamUrl)
    )) {
      urls.add(defaultRadio.streamUrl);
      additions.push(defaultRadio);
    }
  }

  return { additions, deletions, updates };
}

export function getAdditionDependencies(
  changes: SyncChanges
): Map<string, SyncChanges["updates"]> {
  const dependencies = new Map<string, SyncChanges["updates"]>();
  for (const addition of changes.additions) {
    const updates = changes.updates.filter(
      ({ existing }) => existing.streamUrl === addition.streamUrl
    );
    if (updates.length > 0) {
      dependencies.set(addition.name, updates);
    }
  }
  return dependencies;
}

function createSystemRadio(radio: Radio): RadioRecord {
  return {
    description: radio.description,
    enabled: true,
    id: generateId(),
    isSystem: true,
    logoUrl: radio.logoUrl,
    metadataConfig: radio.metadataConfig,
    name: radio.name,
    order: radio.order ?? 0,
    streamFormat: radio.streamFormat,
    streamUrl: radio.streamUrl,
    websiteUrl: radio.websiteUrl,
  };
}

async function persistRadioChanges(write: () => void): Promise<void> {
  const transaction = createTransaction({
    mutationFn: ({ transaction: pending }) =>
      radiosCollection.utils.acceptMutations(pending),
  });
  try {
    transaction.mutate(write);
  } catch (error) {
    transaction.rollback();
    throw error;
  }
  await transaction.when("settled");
}

export async function applySyncChanges(changes: SyncChanges): Promise<void> {
  const current = radiosCollection.state;
  const deletions = new Set(
    changes.deletions.map((radio) => radio.id).filter((id) => current.has(id))
  );
  const updates = new Map(
    changes.updates
      .filter(({ existing, incoming }) => {
        const radio = current.get(existing.id);
        return (
          radio && !deletions.has(radio.id) && hasRadioChanged(radio, incoming)
        );
      })
      .map(({ existing, incoming }) => [existing.id, incoming])
  );
  const names = new Set<string>();
  const urls = new Set<string>();
  for (const radio of current.values()) {
    if (!deletions.has(radio.id)) {
      names.add(radio.name);
      urls.add(updates.get(radio.id)?.streamUrl ?? radio.streamUrl);
    }
  }
  const additions: RadioRecord[] = [];
  for (const radio of changes.additions) {
    if (names.has(radio.name) || urls.has(radio.streamUrl)) {
      continue;
    }
    names.add(radio.name);
    urls.add(radio.streamUrl);
    additions.push(createSystemRadio(radio));
  }

  await persistRadioChanges(() => {
    if (updates.size > 0) {
      radiosCollection.update([...updates.keys()], (drafts) => {
        for (const draft of drafts) {
          const incoming = updates.get(draft.id);
          if (incoming) {
            draft.streamUrl = incoming.streamUrl;
            draft.streamFormat = incoming.streamFormat;
            draft.logoUrl = incoming.logoUrl;
            draft.description = incoming.description;
            draft.websiteUrl = incoming.websiteUrl;
            draft.metadataConfig = incoming.metadataConfig;
          }
        }
      });
    }
    if (additions.length > 0) {
      radiosCollection.insert(additions);
    }
    if (deletions.size > 0) {
      radiosCollection.delete([...deletions]);
    }
  });
}

export function reorderRadios(orderedIds: string[]): Promise<void> {
  const orders = new Map<string, number>();
  for (const [index, id] of orderedIds.entries()) {
    const radio = radiosCollection.state.get(id);
    if (radio && radio.order !== index) {
      orders.set(id, index);
    }
  }
  return persistRadioChanges(() => {
    if (orders.size > 0) {
      radiosCollection.update([...orders.keys()], (drafts) => {
        for (const draft of drafts) {
          draft.order = orders.get(draft.id) ?? draft.order;
        }
      });
    }
  });
}

export async function initializeRadios(): Promise<SyncChanges | null> {
  const existing = await radiosCollection.stateWhenReady();

  if (existing.size === 0) {
    const radios = defaultRadios.map(createSystemRadio);
    await radiosStorage.persistOrKeepInMemory(
      () => persistRadioChanges(() => radiosCollection.insert(radios)),
      "radios"
    );
    return null;
  }

  const changes = getSyncChanges();

  if (changes.deletions.length > 0) {
    try {
      await applySyncChanges({
        additions: [],
        deletions: changes.deletions,
        updates: [],
      });
    } catch (error) {
      reportFirstFailureOf("removeRetiredRadios")(error);
      return null;
    }
    changes.deletions = [];
  }

  if (changes.updates.length > 0 || changes.additions.length > 0) {
    return changes;
  }

  return null;
}

export function getAllRadios(): RadioRecord[] {
  const radios = [...radiosCollection.state.values()];
  return radios.toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
