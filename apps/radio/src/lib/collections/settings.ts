import {
  createCollection,
  localStorageCollectionOptions,
} from "@tanstack/react-db";
import { z } from "zod";

import { isWebKitBrowser } from "@/lib/audio/playback/browser-support";
import { getChangelogSeenAt, markChangelogSeen } from "@/lib/changelog";

import { CHANGELOG_STORAGE_KEY, settings as defaultSettings } from "../const";
import { normalizePlayerMode } from "../normalize-player-mode";
import { createMemoryFallbackStorage } from "./memory-fallback-storage";
import { repairRow } from "./repair-row";

const playerModeSchema = z.enum(["node", "single", "dj"]);

const playerSettingsSchema = z.object({
  mode: playerModeSchema.default("single"),
  restoreStateOnLoad: z.boolean().default(true),
});

const delaySettingsSchema = z.object({
  cueDelayMs: z.number().min(0).max(500).default(0),
  mainDelayMs: z.number().min(0).max(500).default(0),
});

const inputDeckSettingsSchema = z.object({
  channelFilter: z.number().min(-1).max(1),
  collapsed: z.boolean(),
  deviceId: z.string().nullable(),
  effectsDryWet: z.number().min(0).max(1),
  goLiveOnStart: z.boolean(),
  pan: z.number().min(-1).max(1),
  volume: z.number().min(0).max(1.585),
});

const audioSettingsSchema = z.object({
  cueOutputId: z.string().nullable().default(null),
  delay: delaySettingsSchema.optional(),
  inputDeck: inputDeckSettingsSchema.optional(),
  mainOutputId: z.string().default("default"),
});

const settingsSchema = z.object({
  audio: audioSettingsSchema.optional(),
  id: z.string(),
  player: playerSettingsSchema,
});

export type SettingsRecord = z.infer<typeof settingsSchema>;

const SETTINGS_ID = "app-settings";

export const SETTINGS_STORAGE_KEY = "radio-app-settings";

const startupSettings = (): SettingsRecord => ({
  id: SETTINGS_ID,
  player: {
    mode: defaultSettings.player.mode,
    restoreStateOnLoad: defaultSettings.player.restoreStateOnLoad ?? true,
  },
});

/** As saved: `migrateLegacyPlayerMode` looks after a mode of another release. */
const storedSettingsSchema = settingsSchema.extend({
  player: playerSettingsSchema.extend({ mode: z.string() }),
});

/** The stored mode the settings migration replaced, if it replaced one. */
let replacedPlayerMode: string | undefined;

const getSettingsKey = (settings: SettingsRecord) => settings.id;
const settingsStorage = createMemoryFallbackStorage(getSettingsKey, {
  repair: (row, key) =>
    key === SETTINGS_ID
      ? repairRow(storedSettingsSchema, row, startupSettings())
      : undefined,
});

const settingsCollectionOptions = localStorageCollectionOptions({
  // Keep rows resident: the app reads `.state` outside live queries, and
  // TanStack DB reclaims unsubscribed collections after `gcTime` otherwise.
  gcTime: 0,
  getKey: getSettingsKey,
  id: "settings",
  schema: settingsSchema,
  startSync: true,
  storage: settingsStorage.rows,
  storageEventApi: settingsStorage.storageEventApi,
  storageKey: SETTINGS_STORAGE_KEY,
});
// TanStack's metadata callback reads window.localStorage again on every write.
// This collection always uses our custom adapter, even when storage is blocked.
settingsCollectionOptions.sync.getSyncMetadata = () => ({
  storageKey: SETTINGS_STORAGE_KEY,
  storageType: "custom",
});

export const settingsCollection = createCollection(settingsCollectionOptions);

/** The newest What's new entry's date, set by the build; none in tests. */
function getNewestChangelogDate(): string | undefined {
  return typeof __CHANGELOG_NEWEST_DATE__ === "string"
    ? __CHANGELOG_NEWEST_DATE__
    : undefined;
}

/**
 * Initialize settings with defaults if empty
 */
export async function initializeSettings(): Promise<void> {
  // Wait for collection to load from localStorage first
  const existing = await settingsCollection.stateWhenReady();

  if (!existing.has(SETTINGS_ID)) {
    // A first visit has nothing new to catch up on. Marked before the insert
    // so anything waiting for settings already sees the mark. A reset keeps
    // the mark it finds, so unread changes stay unread. The mark is the
    // newest entry's date, not this browser's clock, which can be off.
    if (getChangelogSeenAt(CHANGELOG_STORAGE_KEY) === null) {
      markChangelogSeen(CHANGELOG_STORAGE_KEY, getNewestChangelogDate());
    }
    await insertStartupSettings([startupSettings()]);
  }

  migrateLegacyPlayerMode();
}

/** Insert the settings the app starts with, in memory if they cannot be saved. */
function insertStartupSettings(rows: SettingsRecord[]): Promise<void> {
  return settingsStorage.persistOrKeepInMemory(
    () => settingsCollection.insert(rows).when("settled"),
    "settings"
  );
}

/**
 * Settings step of the Multiple → Node migration. A stored "multiple" becomes
 * "node", and an unknown mode becomes "single". Settings load unvalidated, so
 * this runs right after they load, before anything else updates the record.
 * It also runs when another tab writes a legacy mode back. Idempotent.
 *
 * It lives here rather than beside the session step, so the critical settings
 * chunk does not pull in the graph compiler.
 */
export function migrateLegacyPlayerMode(): void {
  const mode: unknown = getSettings()?.player.mode;
  if (mode === undefined) {
    return;
  }
  const next = normalizePlayerMode(mode);
  if (next === mode) {
    return;
  }
  try {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      draft.player.mode = next;
    });
    replacedPlayerMode ??=
      typeof mode === "string" ? mode : JSON.stringify(mode);
  } catch (error) {
    // A record stale elsewhere fails validation on update. Readers normalise
    // the mode, so startup goes on rather than failing here.
    console.warn("[settings] Could not rewrite the legacy player mode", error);
  }
}

/** The mode `migrateLegacyPlayerMode` first replaced, for the backup. */
export function getReplacedPlayerMode(): string | undefined {
  return replacedPlayerMode;
}

/**
 * Get current settings (singleton)
 */
export function getSettings(): SettingsRecord | undefined {
  return settingsCollection.state.get(SETTINGS_ID);
}

/** On a first visit the settings arrive a moment after the page. */
export async function waitForSettings(): Promise<void> {
  if (getSettings()) {
    return;
  }
  await new Promise<void>((resolve) => {
    const subscription = settingsCollection.subscribeChanges(() => {
      if (getSettings()) {
        subscription.unsubscribe();
        resolve();
      }
    });
  });
}

/**
 * Update player mode
 */
export function setPlayerMode(mode: z.infer<typeof playerModeSchema>): void {
  const existing = getSettings();
  if (existing) {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      draft.player.mode = mode;
    });
  } else {
    settingsCollection.insert({
      id: SETTINGS_ID,
      player: {
        mode,
        restoreStateOnLoad: true,
      },
    });
  }
}

/**
 * Update restore state on load setting
 */
export function setRestoreStateOnLoad(restore: boolean): void {
  const existing = getSettings();
  if (existing) {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      draft.player.restoreStateOnLoad = restore;
    });
  }
}

/**
 * Update full player settings
 */
export function updatePlayerSettings(
  updater: (player: SettingsRecord["player"]) => Partial<{
    mode: "single" | "node" | "dj";
    restoreStateOnLoad: boolean;
  }>
): void {
  const existing = getSettings();
  if (existing) {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      const updates = updater(existing.player);
      if (updates.mode !== undefined) {
        draft.player.mode = updates.mode;
      }
      if (updates.restoreStateOnLoad !== undefined) {
        draft.player.restoreStateOnLoad = updates.restoreStateOnLoad;
      }
    });
  }
}

// ============================================
// Audio Settings
// ============================================

/**
 * Get audio settings with defaults
 */
export function getAudioSettings(): NonNullable<SettingsRecord["audio"]> {
  const settings = getSettings();
  return (
    settings?.audio ?? {
      cueOutputId: null,
      delay: {
        cueDelayMs: 0,
        mainDelayMs: 0,
      },
      mainOutputId: "default",
    }
  );
}

/**
 * Get delay settings with defaults
 */
export function getDelaySettings(): {
  mainDelayMs: number;
  cueDelayMs: number;
} {
  const audio = getAudioSettings();
  return audio.delay ?? { cueDelayMs: 0, mainDelayMs: 0 };
}

export function shouldUseNativeSinglePlayback(
  audio = getAudioSettings()
): boolean {
  const mainDelayMs = audio.delay?.mainDelayMs ?? 0;
  // Safari can't delay a station, and one without its delay is better than none.
  return (
    audio.mainOutputId === "default" && (mainDelayMs === 0 || isWebKitBrowser())
  );
}

/**
 * Set main output delay (0-500ms)
 */
export function setMainDelayMs(delayMs: number): void {
  const existing = getSettings();
  if (existing) {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      if (draft.audio) {
        if (draft.audio.delay) {
          draft.audio.delay.mainDelayMs = delayMs;
        } else {
          draft.audio.delay = { cueDelayMs: 0, mainDelayMs: delayMs };
        }
      } else {
        draft.audio = {
          cueOutputId: null,
          delay: { cueDelayMs: 0, mainDelayMs: delayMs },
          mainOutputId: "default",
        };
      }
    });
  }
}
