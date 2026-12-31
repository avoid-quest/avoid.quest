/**
 * Raw-storage Migration Scenario (test support)
 *
 * The collections are module singletons that pick their storage when first
 * imported, and bun shares one module registry across test files. So a test
 * that must seed raw localStorage before the collections load runs this file
 * in a fresh bun process: `runRawStorageScenario` spawns it, and the script
 * half seeds the stored records an older release wrote, runs the app's init,
 * performs later settings and session updates, and prints what happened.
 */

import { dirname, resolve } from "node:path";

import { z } from "zod";

const optionsSchema = z.object({
  /** After init, sync a "multiple" record in the way another tab would. */
  crossTab: z.boolean(),
  /**
   * Store the saved stations beside an entry TanStack DB cannot read, so
   * they load only once radio init recovers them, and boot as the page
   * does: playback preparation starts as soon as settings are ready.
   */
  damagedRadios: z.boolean().default(false),
  /**
   * Once the older release's records are seeded, localStorage holds only
   * this many more characters, as a store near its quota does.
   */
  quotaHeadroom: z.number().optional(),
  restoreStateOnLoad: z.boolean(),
  /**
   * Seed settings that are stale elsewhere too, so any update of them fails
   * validation. Init must still finish.
   */
  staleSettings: z.boolean().default(false),
});

export type RawStorageScenarioOptions = z.input<typeof optionsSchema>;

const backupSchema = z.object({
  mode: z.string().nullable(),
  session: z.unknown(),
});

const resultSchema = z.object({
  backup: backupSchema.nullable(),
  /** Whether the synced "multiple" record reached the collection at all. */
  crossTabMultipleSynced: z.boolean().nullable(),
  crossTabNodeUnchanged: z.boolean().nullable(),
  /** Errors thrown by init or the later updates, as `name: message`. */
  errors: z.array(z.string()),
  laneVolumes: z.array(z.number()),
  masterVolume: z.number().optional(),
  mode: z.string().optional(),
  nodeStations: z.array(z.string()),
  /** Writes of the playback sessions that localStorage refused. */
  refusedSessionWrites: z.number(),
  sessionIds: z.array(z.string()),
  /** Session ids and mode as written to localStorage, not as held in memory. */
  storedMode: z.unknown(),
  storedSessionIds: z.array(z.string()),
});

export type RawStorageScenarioResult = z.infer<typeof resultSchema>;

/** Rows as TanStack DB's local storage keeps them, by key. */
const storedRowsSchema = z.record(
  z.string(),
  z.object({
    data: z.looseObject({
      id: z.string(),
      player: z.looseObject({ mode: z.unknown() }).optional(),
    }),
    versionKey: z.string(),
  })
);
const RESULT_PREFIX = "RAW_STORAGE_SCENARIO:";
const SESSIONS_KEY = "radio-app-playback-sessions";
const SETTINGS_KEY = "radio-app-settings";
const BACKUP_KEY = "radio-app-multiple-backup";

/** A scenario that runs longer has hung, as a page that never yields. */
const SCENARIO_TIMEOUT_MS = 4000;

export async function runRawStorageScenario(
  options: RawStorageScenarioOptions
): Promise<RawStorageScenarioResult> {
  const child = Bun.spawn(
    [process.execPath, import.meta.path, JSON.stringify(options)],
    {
      cwd: resolve(dirname(import.meta.path), "../../../.."),
      killSignal: "SIGKILL",
      stderr: "pipe",
      stdout: "pipe",
      timeout: SCENARIO_TIMEOUT_MS,
    }
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  const line = stdout
    .split("\n")
    .find((entry) => entry.startsWith(RESULT_PREFIX));
  if (exitCode !== 0 || !line) {
    throw new Error(`Scenario exited ${exitCode}:\n${stdout}\n${stderr}`);
  }
  return resultSchema.parse(JSON.parse(line.slice(RESULT_PREFIX.length)));
}

type MemoryStorage = Storage & {
  /** Refuses a write that would hold more than `headroom` more characters. */
  limitTo: (headroom: number) => void;
  /** Writes refused per key. */
  refused: Map<string, number>;
};

function createMemoryStorage(): MemoryStorage {
  const state = new Map<string, string>();
  const refused = new Map<string, number>();
  let quota = Number.POSITIVE_INFINITY;
  const size = () =>
    [...state].reduce(
      (total, [key, value]) => total + key.length + value.length,
      0
    );
  return {
    clear: () => state.clear(),
    getItem: (key) => state.get(key) ?? null,
    key: (index) => [...state.keys()][index] ?? null,
    get length() {
      return state.size;
    },
    limitTo: (headroom) => {
      quota = size() + headroom;
    },
    refused,
    removeItem: (key) => {
      state.delete(key);
    },
    setItem: (key, value) => {
      const previous = state.get(key);
      const next =
        size() -
        (previous === undefined ? 0 : key.length + previous.length) +
        key.length +
        value.length;
      if (next > quota) {
        refused.set(key, (refused.get(key) ?? 0) + 1);
        throw new DOMException(
          "The quota has been exceeded.",
          "QuotaExceededError"
        );
      }
      state.set(key, value);
    },
  };
}

/** A collection's records, keyed the way TanStack DB's local storage is. */
function storedRecords(
  records: readonly ({ id: string } & Record<string, unknown>)[]
) {
  return Object.fromEntries(
    records.map((data, index) => [
      `s:${data.id}`,
      { data, versionKey: `legacy-${index}` },
    ])
  );
}

const station = (id: string) => ({
  id,
  name: id.toUpperCase(),
  streamUrl: `https://radio.example/${id}.mp3`,
});

/**
 * A channel as an older release stored it: no `order`, `autoplay` or cue, and
 * KEXP's snapshot holds a metadata kind the current schema no longer knows.
 */
function legacyChannel(id: string, volume: number) {
  return {
    channelFilter: 0,
    effects: [],
    effectsDryWet: 1,
    filter: {
      enabled: false,
      frequency: 1000,
      gain: 0,
      Q: 1,
      type: "lowpass",
    },
    id: `multi:${id}`,
    muted: false,
    pan: 0,
    radio:
      id === "kexp"
        ? { ...station(id), metadataConfig: { kind: "retired-provider" } }
        : station(id),
    role: "multiple",
    speed: 1,
    volume,
  };
}

/** The "multiple" record an older release left, before tempo existed. */
const legacyMultipleRecord = (masterVolume: number) => ({
  activeChannelId: null,
  channels: [
    legacyChannel("kexp", 0.9),
    legacyChannel("rg_gone", 0.5),
    legacyChannel("rg_live", 1),
  ],
  crossfadePosition: 0.5,
  headphoneVolume: 1,
  id: "multiple",
  masterVolume,
});

const settle = (): Promise<void> => Bun.sleep(20);

async function runScenario({
  crossTab,
  damagedRadios,
  quotaHeadroom,
  restoreStateOnLoad,
  staleSettings,
}: z.infer<typeof optionsSchema>): Promise<RawStorageScenarioResult> {
  const localStorage = createMemoryStorage();
  const readRows = (key: string) =>
    storedRowsSchema.parse(JSON.parse(localStorage.getItem(key) ?? "{}"));
  const sessionStorage = createMemoryStorage();
  const window = Object.assign(new EventTarget(), {
    localStorage,
    sessionStorage,
  });
  for (const [key, value] of Object.entries({
    localStorage,
    sessionStorage,
    window,
  })) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify(
      storedRecords([
        {
          id: "app-settings",
          player: { mode: "multiple", restoreStateOnLoad },
          ...(staleSettings ? { audio: { delay: { mainDelayMs: 9000 } } } : {}),
        },
      ])
    )
  );
  localStorage.setItem(
    "radio-app-radios",
    JSON.stringify({
      ...storedRecords([
        { ...station("kexp"), enabled: true, isSystem: false, order: 0 },
      ]),
      ...(damagedRadios ? { "s:broken": { invalid: true } } : {}),
    })
  );
  localStorage.setItem(
    SESSIONS_KEY,
    JSON.stringify(storedRecords([legacyMultipleRecord(0.3)]))
  );
  if (quotaHeadroom !== undefined) {
    localStorage.limitTo(quotaHeadroom);
  }

  const errors: string[] = [];
  const attempt = (run: () => void) => {
    try {
      run();
    } catch (error) {
      errors.push(
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error)
      );
    }
  };

  const collections = await import("../index");
  collections.addSessionRadio(station("rg_live"));
  const recordError = (error: unknown) => {
    errors.push(
      error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    );
  };
  if (damagedRadios) {
    const { initializeCriticalCollections, preparePlaybackSessions } =
      await import("../initialize");
    // Radio init is slower than settings, as on a large library.
    const { radiosCollection } = collections;
    const radiosReady = radiosCollection.stateWhenReady.bind(radiosCollection);
    radiosCollection.stateWhenReady = async () => {
      radiosCollection.stateWhenReady = radiosReady;
      await settle();
      return radiosReady();
    };
    let prepared: Promise<void> | undefined;
    await initializeCriticalCollections(() => {
      prepared = preparePlaybackSessions();
    }).catch(recordError);
    await prepared?.catch(recordError);
  } else {
    await collections.initializeCollections().catch(recordError);
  }
  const { playbackSessionsCollection, getPlaybackSession } = collections;

  const node = getPlaybackSession("node");
  const nodeStations =
    node?.graph?.nodes
      .filter((entry) => entry.type === "station")
      .map((entry) => entry.id) ?? [];
  const masterVolume = node?.masterVolume;

  // Later updates validate the whole merged record.
  attempt(() => collections.setRestoreStateOnLoad(restoreStateOnLoad));
  attempt(() => collections.updatePlayerSettings(() => ({ mode: "node" })));
  attempt(() =>
    collections.updatePlaybackChannel("node", "n:src-kexp", (draft) => {
      draft.volume = 0.9;
    })
  );
  for (const id of ["single", "node", "dj"] as const) {
    attempt(() =>
      collections.updatePlaybackSession(id, (draft) => {
        draft.masterVolume ??= 1;
      })
    );
  }

  let crossTabNodeUnchanged: boolean | null = null;
  let crossTabMultipleSynced: boolean | null = null;
  if (crossTab) {
    crossTabMultipleSynced = false;
    const { LEGACY_MULTIPLE_SESSION_ID } = await import("./legacy-records");
    const subscription = playbackSessionsCollection.subscribeChanges(
      (changes) => {
        crossTabMultipleSynced ||= changes.some(
          (change) =>
            change.key === LEGACY_MULTIPLE_SESSION_ID &&
            change.type === "insert"
        );
      }
    );
    const before = JSON.stringify(getPlaybackSession("node"));
    const multiple = {
      data: legacyMultipleRecord(0.1),
      versionKey: "other-tab",
    };
    localStorage.setItem(
      SESSIONS_KEY,
      JSON.stringify({ ...readRows(SESSIONS_KEY), "s:multiple": multiple })
    );
    window.dispatchEvent(
      Object.assign(new Event("storage"), {
        key: SESSIONS_KEY,
        storageArea: localStorage,
      })
    );
    await settle();
    subscription.unsubscribe();
    crossTabNodeUnchanged =
      JSON.stringify(getPlaybackSession("node")) === before;
  }
  await settle();

  const backup = localStorage.getItem(BACKUP_KEY);
  return {
    backup: backup ? backupSchema.parse(JSON.parse(backup)) : null,
    crossTabMultipleSynced,
    crossTabNodeUnchanged,
    errors,
    laneVolumes:
      getPlaybackSession("node")?.channels.map((channel) => channel.volume) ??
      [],
    masterVolume,
    mode: collections.getSettings()?.player.mode,
    nodeStations,
    refusedSessionWrites: localStorage.refused.get(SESSIONS_KEY) ?? 0,
    sessionIds: [...playbackSessionsCollection.state.keys()].toSorted(),
    storedMode: readRows(SETTINGS_KEY)["s:app-settings"]?.data.player?.mode,
    storedSessionIds: Object.values(readRows(SESSIONS_KEY))
      .map(({ data }) => data.id)
      .toSorted(),
  };
}

if (import.meta.main) {
  const options = optionsSchema.parse(JSON.parse(process.argv[2] ?? "{}"));
  const result = await runScenario(options);
  // oxlint-disable-next-line no-console -- the test that started this process reads its result there
  console.log(`${RESULT_PREFIX}${JSON.stringify(result)}`);
  process.exit(0);
}
