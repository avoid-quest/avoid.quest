import {
  collectLocalNamModelIds,
  createLocalNamModelId,
  DEFAULT_EFFECT_TEMPO,
  deleteUnreferencedNamModels,
  getNamModel,
  normalizeEffectTree,
  normalizeTempoBpm,
  saveNamModel,
  updateEffectInTree,
  visitEffectTree,
} from "@avoid.quest/media/opendaw";
import {
  createCollection,
  createTransaction,
  localStorageCollectionOptions,
} from "@tanstack/react-db";
import { z } from "zod";

import { effectConfigSchema } from "@/lib/audio/dsp/effects/effect-config-schema";
import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import type { Radio } from "@/lib/audio/playback/types";
import { getBrowserStorage } from "@/lib/browser-storage";
import { radioMetadataConfigSchema } from "@/lib/metadata/schema";
import { getRetainedNodeGraphs, nodeStore } from "@/lib/node-graph/node-store";
import type { NodeStoreState } from "@/lib/node-graph/node-store";
import {
  EFFECT_NODE_TYPES,
  getNodeGraphReadOnlyVersion,
  isRadioSourceNode,
  nodeGraphSchema,
} from "@/lib/node-graph/schema";
import type { NodeGraph } from "@/lib/node-graph/schema";
import { nodeSessionRecord } from "@/lib/node-graph/session-record";
import { buildNodeGraphFromTemplate } from "@/lib/node-graph/templates";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";
import { forgetDesk } from "@/lib/on-player/desk-key";

import { createMemoryFallbackStorage } from "./memory-fallback-storage";
import {
  migrateMultipleSession,
  watchLegacyMultipleWrites,
} from "./migrations/multiple-to-node";
import { migrateNodeGraphSession } from "./migrations/node-graph-v2";
import { flushPlaybackSessionWrites } from "./node-session-persistence";
import { radiosCollection } from "./radios";
import { repairRow } from "./repair-row";
import { platformMetadataSchema } from "./schemas";
import {
  addSessionRadio,
  isSessionRadio,
  sessionRadiosCollection,
  wasSessionRadioEvicted,
  wasSessionRadioRemoved,
} from "./session-radios";
import { settingsCollection } from "./settings";
import {
  convertStoredSession,
  convertStoredSessions,
  withBalanceMark,
} from "./stored-retired-effects";

export const PLAYBACK_SESSIONS_STORAGE_KEY = "radio-app-playback-sessions";
const SETTINGS_ID = "app-settings";

export const PLAYBACK_SESSION_IDS = ["single", "node", "dj"] as const;
export type PlaybackSessionId = (typeof PLAYBACK_SESSION_IDS)[number];

export const SINGLE_ACTIVE_CHANNEL_ID = "single-a";
export const SINGLE_STANDBY_CHANNEL_ID = "single-b";
export const DECK_A_CHANNEL_ID = "deck-a";
export const DECK_B_CHANNEL_ID = "deck-b";

const LEGACY_SINGLE_STATE_KEY = "radio-app-single-state";
const LEGACY_DJ_DECKS_KEY = "radio-app-dj-decks";
const LEGACY_DJ_MIXER_KEY = "radio-app-dj-mixer";

const radioSchema = z
  .object({
    countryTitle: z.string().optional(),
    description: z.string().optional(),
    enabled: z.boolean().optional(),
    id: z.union([z.string(), z.number()]).optional(),
    isSystem: z.boolean().optional(),
    logoUrl: z.string().optional(),
    metadataConfig: radioMetadataConfigSchema.optional(),
    name: z.string(),
    order: z.number().optional(),
    placeTitle: z.string().optional(),
    platformMetadata: platformMetadataSchema,
    streamFormat: z.enum(["hls", "progressive"]).optional(),
    streamUrl: z.string(),
    websiteUrl: z.string().optional(),
  })
  .nullable();

const filterConfigSchema = z.object({
  enabled: z.boolean(),
  frequency: z.number(),
  gain: z.number(),
  Q: z.number(),
  type: z.enum([
    "lowpass",
    "highpass",
    "bandpass",
    "lowshelf",
    "highshelf",
    "peaking",
    "notch",
    "allpass",
  ]),
});

const playbackChannelRoleSchema = z.enum([
  "single-primary",
  "single-secondary",
  "deck-a",
  "deck-b",
  "node",
]);

const playbackChannelSchema = z.object({
  autoplay: z.boolean().default(true),
  channelFilter: z.number(),
  cueEnabled: z.boolean().default(false),
  effects: z.array(effectConfigSchema),
  effectsDryWet: z.number(),
  filter: filterConfigSchema,
  id: z.string(),
  muted: z.boolean(),
  order: z.number().default(0),
  pan: z.number(),
  /** The second a song was at. */
  position: z.number().nonnegative().optional(),
  radio: radioSchema,
  repeat: z.boolean().default(false),
  role: playbackChannelRoleSchema,
  speed: z.number(),
  volume: z.number(),
});

const playbackSessionSchema = z
  .object({
    activeChannelId: z.string().nullable().default(null),
    channels: z.array(playbackChannelSchema),
    crossfadePosition: z.number().default(0.5),
    graph: nodeGraphSchema.optional(),
    headphoneVolume: z.number().default(1),
    id: z.enum(PLAYBACK_SESSION_IDS),
    masterVolume: z.number().default(1),
    /** When it was made, as by a Reset: what a tab kept of the one before is void. */
    startedAt: z.number().optional(),
    tempo: z.number().positive().default(DEFAULT_EFFECT_TEMPO),
  })
  .transform((session) => ({
    ...session,
    channels: session.channels.map((channel) => ({
      ...channel,
      effects: normalizeEffectTree(channel.effects),
    })),
    tempo: normalizeTempoBpm(session.tempo),
  }));

export type PlaybackChannelRecord = z.infer<typeof playbackChannelSchema>;
export type PlaybackSessionRecord = z.infer<typeof playbackSessionSchema>;

export function parsePlaybackSessionRecord(
  value: unknown
): PlaybackSessionRecord {
  return playbackSessionSchema.parse(convertStoredSession(value));
}

const DEFAULT_FILTER: PlaybackChannelRecord["filter"] = {
  enabled: false,
  frequency: 1000,
  gain: 0,
  Q: 1,
  type: "lowpass",
};

export function createDefaultChannel(
  id: string,
  role: PlaybackChannelRecord["role"],
  order = 0
): PlaybackChannelRecord {
  return {
    autoplay: true,
    channelFilter: 0,
    cueEnabled: false,
    effects: [],
    effectsDryWet: 1,
    filter: { ...DEFAULT_FILTER },
    id,
    muted: false,
    order,
    pan: 0,
    radio: null,
    repeat: false,
    role,
    speed: 1,
    volume: 1,
  };
}

/** A channel radio as the session schema accepts it, or null. */
export function normalizeRadio(value: unknown): Radio | null {
  const parsed = radioSchema.safeParse(value);
  return parsed.success ? (parsed.data as Radio | null) : null;
}

function normalizeChannel(
  value: unknown,
  fallback: PlaybackChannelRecord
): PlaybackChannelRecord {
  const parsed = playbackChannelSchema.safeParse(value);
  if (!parsed.success) {
    return fallback;
  }
  return {
    ...parsed.data,
    effects: normalizeEffectTree(parsed.data.effects),
  };
}

function readLegacyLocalStorage<T>(key: string): T | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function readLegacyCollectionState<
  T extends { state?: { values?: unknown[] } },
>(key: string): unknown[] {
  const parsed = readLegacyLocalStorage<T>(key);
  const values = parsed?.state?.values;
  return Array.isArray(values) ? values : [];
}

function isSessionOnlyRadio(radio: Radio | null): boolean {
  return radio ? isSessionRadio(radio) : false;
}

function readStoredSessionRadioIds(): Set<string> {
  return new Set(
    [...sessionRadiosCollection.state.values()].map((radio) => String(radio.id))
  );
}

export function buildSingleSessionFromLegacyState(legacySingle?: {
  radio?: unknown;
  volume?: number;
}): PlaybackSessionRecord {
  const defaultPrimary = createDefaultChannel(
    SINGLE_ACTIVE_CHANNEL_ID,
    "single-primary",
    0
  );
  const defaultSecondary = createDefaultChannel(
    SINGLE_STANDBY_CHANNEL_ID,
    "single-secondary",
    1
  );
  const radio = normalizeRadio(legacySingle?.radio ?? null);
  const volume =
    typeof legacySingle?.volume === "number" ? legacySingle.volume : 1;

  return {
    activeChannelId: radio ? SINGLE_ACTIVE_CHANNEL_ID : null,
    channels: [
      {
        ...defaultPrimary,
        radio,
        volume,
      },
      defaultSecondary,
    ],
    crossfadePosition: 0.5,
    headphoneVolume: 1,
    id: "single",
    masterVolume: 1,
    tempo: DEFAULT_EFFECT_TEMPO,
  };
}

function readLegacySingleState():
  | {
      radio?: unknown;
      volume?: number;
    }
  | undefined {
  const legacySingleValues = readLegacyCollectionState<{
    state?: { values?: { radio?: unknown; volume?: number }[] };
  }>(LEGACY_SINGLE_STATE_KEY);
  return legacySingleValues[0] as
    | { radio?: unknown; volume?: number }
    | undefined;
}

export function buildDjSessionFromLegacyState(params?: {
  legacyDecks?: unknown[];
  legacyMixer?: {
    crossfadePosition?: number;
    masterVolume?: number;
    headphoneVolume?: number;
    deckACueEnabled?: boolean;
    deckBCueEnabled?: boolean;
  };
}): PlaybackSessionRecord {
  const defaultDeckA = createDefaultChannel(DECK_A_CHANNEL_ID, "deck-a", 0);
  const defaultDeckB = createDefaultChannel(DECK_B_CHANNEL_ID, "deck-b", 1);
  const legacyDecks = params?.legacyDecks ?? [];
  const legacyDeckMap = new Map(
    legacyDecks
      .map((deck) => deck as { id?: string })
      .filter((deck) => typeof deck.id === "string")
      .map((deck) => [deck.id as string, deck])
  );
  const legacyMixer = params?.legacyMixer;

  const legacyDeckA = legacyDeckMap.get(DECK_A_CHANNEL_ID) as
    | Record<string, unknown>
    | undefined;
  const legacyDeckB = legacyDeckMap.get(DECK_B_CHANNEL_ID) as
    | Record<string, unknown>
    | undefined;

  const deckA = normalizeChannel(
    {
      ...defaultDeckA,
      ...legacyDeckA,
      cueEnabled: legacyMixer?.deckACueEnabled ?? false,
      id: DECK_A_CHANNEL_ID,
      radio: normalizeRadio(legacyDeckA?.radio ?? null),
      role: "deck-a",
    },
    defaultDeckA
  );
  const deckB = normalizeChannel(
    {
      ...defaultDeckB,
      ...legacyDeckB,
      cueEnabled: legacyMixer?.deckBCueEnabled ?? false,
      id: DECK_B_CHANNEL_ID,
      radio: normalizeRadio(legacyDeckB?.radio ?? null),
      role: "deck-b",
    },
    defaultDeckB
  );

  return {
    activeChannelId: null,
    channels: [deckA, deckB],
    crossfadePosition: legacyMixer?.crossfadePosition ?? 0.5,
    headphoneVolume: legacyMixer?.headphoneVolume ?? 1,
    id: "dj",
    masterVolume: legacyMixer?.masterVolume ?? 1,
    tempo: DEFAULT_EFFECT_TEMPO,
  };
}

function readLegacyDjState(): {
  legacyDecks: unknown[];
  legacyMixer:
    | {
        crossfadePosition?: number;
        masterVolume?: number;
        headphoneVolume?: number;
        deckACueEnabled?: boolean;
        deckBCueEnabled?: boolean;
      }
    | undefined;
} {
  const legacyDecks = readLegacyCollectionState<{
    state?: {
      values?: {
        id?: string;
        radio?: unknown;
        volume?: number;
        muted?: boolean;
        pan?: number;
        speed?: number;
        channelFilter?: number;
        effects?: unknown[];
        filter?: unknown;
        effectsDryWet?: number;
        repeat?: boolean;
        autoplay?: boolean;
      }[];
    };
  }>(LEGACY_DJ_DECKS_KEY);

  const legacyMixerValues = readLegacyCollectionState<{
    state?: {
      values?: {
        crossfadePosition?: number;
        masterVolume?: number;
        headphoneVolume?: number;
        deckACueEnabled?: boolean;
        deckBCueEnabled?: boolean;
      }[];
    };
  }>(LEGACY_DJ_MIXER_KEY);

  return {
    legacyDecks,
    legacyMixer: legacyMixerValues[0] as
      | {
          crossfadePosition?: number;
          masterVolume?: number;
          headphoneVolume?: number;
          deckACueEnabled?: boolean;
          deckBCueEnabled?: boolean;
        }
      | undefined,
  };
}

function buildSingleSessionFromLegacy(): PlaybackSessionRecord {
  return buildSingleSessionFromLegacyState(readLegacySingleState());
}

function buildDjSessionFromLegacy(): PlaybackSessionRecord {
  return buildDjSessionFromLegacyState(readLegacyDjState());
}

/**
 * The Starter patch, for a new node session: one empty Station slot wired to
 * Speakers. "All my stations" and the other templates stay in the Templates
 * menu.
 */
function buildDefaultNodeSession(): PlaybackSessionRecord {
  return nodeSessionRecord(buildNodeGraphFromTemplate("starter"));
}

function upsertSession(session: PlaybackSessionRecord): void {
  if (session.id === "node" && getNodeSessionReadOnlyVersion() !== null) {
    return;
  }
  const existing = playbackSessionsCollection.state.get(session.id);
  if (existing) {
    playbackSessionsCollection.update(session.id, (draft) => {
      Object.assign(draft, session);
    });
    return;
  }
  playbackSessionsCollection.insert({ ...session, startedAt: Date.now() });
}

/** Ids of the session radios Stations in `graph` hold. */
function collectGraphSessionRadioIds(
  graph: NodeGraph | null | undefined
): Set<string> {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  return new Set(
    nodes.flatMap((node) => {
      const radio = isRadioSourceNode(node) ? (node.data.radio as Radio) : null;
      return radio && isSessionOnlyRadio(radio) ? [String(radio.id)] : [];
    })
  );
}

/**
 * Registers every session radio a Station in `graph` holds back into this
 * tab's session radios. The patch stores the whole radio, so a station
 * picked from search and never saved keeps playing in a new tab, as it
 * does after a reload; without this its Station stayed filled with no
 * lane behind it.
 *
 * One this tab removed on purpose, or let go to make room for newer ones,
 * stays out while the patch keeps holding it. A Station that comes back
 * with this write (Undo after deleting it in Node, say) registers its radio
 * again; `previous` is the patch the write replaces, and `onlyReturning`
 * limits registration to those.
 */
function registerNodeSessionRadios(
  graph: NodeGraph,
  previous?: NodeGraph | null,
  onlyReturning = false
): void {
  const sessionRadioIds = readStoredSessionRadioIds();
  const previousIds = previous ? collectGraphSessionRadioIds(previous) : null;
  for (const node of graph.nodes) {
    const radio = isRadioSourceNode(node) ? (node.data.radio as Radio) : null;
    if (!(radio && isSessionOnlyRadio(radio))) {
      continue;
    }
    const id = String(radio.id);
    if (sessionRadioIds.has(id)) {
      continue;
    }
    const returning = previousIds !== null && !previousIds.has(id);
    if (
      returning ||
      !(
        onlyReturning ||
        wasSessionRadioRemoved(id) ||
        wasSessionRadioEvicted(id)
      )
    ) {
      addSessionRadio(radio);
      sessionRadioIds.add(id);
    }
  }
}

/** Persist a prevalidated patch without importing the graph compiler at startup. */
export function persistPreparedNodeSession(
  graph: NodeGraph,
  prepared: PlaybackSessionRecord
): NodeGraph {
  registerNodeSessionRadios(
    graph,
    playbackSessionsCollection.state.get("node")?.graph
  );
  holdNodeNamModels(collectSessionNamModelIds(prepared));
  if (playbackSessionsCollection.state.has("node")) {
    const previousModelIds = collectReleasableNamModelIds(
      playbackSessionsCollection.state.get("node")
    );
    updatePlaybackSessionRecord("node", (draft) => {
      draft.graph = prepared.graph;
      draft.channels = prepared.channels;
      draft.activeChannelId = prepared.activeChannelId;
      draft.masterVolume = prepared.masterVolume;
    });
    scheduleNamModelCleanup(previousModelIds);
  } else {
    playbackSessionsCollection.insert(prepared);
  }
  return prepared.graph as NodeGraph;
}

/** Registers the stored patch's session radios in this tab. */
function restoreNodeSessionRadios(): void {
  if (getNodeSessionReadOnlyVersion() !== null) {
    return;
  }
  const graph = playbackSessionsCollection.state.get("node")?.graph;
  if (graph) {
    registerNodeSessionRadios(graph);
  }
}

/**
 * Calls `listener` after a storage event for a localStorage key `hears`;
 * the key is null when another tab cleared localStorage. A tab's own
 * writes never call it, rolled-back ones included: the browser sends
 * storage events only to the other tabs.
 */
function subscribeToOtherTabStorageEvents(
  hears: (key: string | null) => boolean,
  listener: () => void
): () => void {
  // Without browser storage, no other tab's write can reach this one.
  const storage =
    typeof window === "undefined"
      ? undefined
      : getBrowserStorage("localStorage", window);
  if (!storage) {
    return () => undefined;
  }
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea !== storage || !hears(event.key)) {
      return;
    }
    // The collection's own storage listener syncs the write first.
    queueMicrotask(listener);
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/**
 * Calls `listener` after another tab writes the local-storage collection
 * stored under `storageKey`, once this tab's collection holds the write.
 * Another tab clearing localStorage writes nothing, and the collection's
 * sync ignores it, so it does not call it either.
 */
export function subscribeToOtherTabStorageWrites(
  storageKey: string,
  listener: () => void
): () => void {
  return subscribeToOtherTabStorageEvents(
    (key) => key === storageKey,
    listener
  );
}

/**
 * Calls `listener` after another tab writes the playback sessions or
 * clears localStorage.
 */
export function subscribeToOtherTabSessionWrites(
  listener: () => void
): () => void {
  return subscribeToOtherTabStorageEvents(
    (key) => key === null || key === PLAYBACK_SESSIONS_STORAGE_KEY,
    listener
  );
}

/**
 * Takes another tab's Node patch into this tab's editor, with `load`
 * replacing the editor document and its history. Its session-only
 * stations register here as an Undo's would (`previous` is the stored
 * patch the other tab replaced), and the history `load` drops releases no
 * NAM model: the other tab's own history may still bring one back.
 */
export function takeOtherTabNodeGraph(
  graph: NodeGraph,
  previous: NodeGraph | null,
  load: () => void
): void {
  if (previous) {
    registerNodeSessionRadios(graph, previous, true);
  }
  releasingDroppedNodeHistory = false;
  try {
    load();
  } finally {
    releasingDroppedNodeHistory = true;
  }
}

/** Node's patch isn't here: it has migrations and a backup of its own. */
const EMPTY_SESSIONS = new Map<string | number, PlaybackSessionRecord>([
  ["dj", buildDjSessionFromLegacyState()],
  ["single", buildSingleSessionFromLegacyState()],
]);

const getSessionKey = (session: PlaybackSessionRecord) => session.id;
const playbackSessionsStorage = createMemoryFallbackStorage(getSessionKey, {
  // Also when a tab with an older release writes.
  read: convertStoredSessions,
  repair: (session, key) => {
    const empty = EMPTY_SESSIONS.get(key);
    return empty && repairRow(playbackSessionSchema, session, empty);
  },
  write: withBalanceMark,
});

const playbackSessionsCollectionOptions = localStorageCollectionOptions({
  // Keep rows resident: the app reads `.state` outside live queries, and
  // TanStack DB reclaims unsubscribed collections after `gcTime` otherwise.
  gcTime: 0,
  getKey: getSessionKey,
  id: "playback-sessions",
  schema: playbackSessionSchema,
  startSync: true,
  storage: playbackSessionsStorage.rows,
  storageEventApi: playbackSessionsStorage.storageEventApi,
  storageKey: PLAYBACK_SESSIONS_STORAGE_KEY,
});
// TanStack's metadata callback reads window.localStorage again on every write.
// This collection always uses our custom adapter, even when storage is blocked.
playbackSessionsCollectionOptions.sync.getSyncMetadata = () => ({
  storageKey: PLAYBACK_SESSIONS_STORAGE_KEY,
  storageType: "custom",
});

export const playbackSessionsCollection = createCollection(
  playbackSessionsCollectionOptions
);

type PlaybackSessionUpdater = (draft: PlaybackSessionRecord) => void;
type PlaybackSessionRecordUpdate = (
  this: typeof playbackSessionsCollection,
  key: PlaybackSessionId,
  updater: PlaybackSessionUpdater
) => void;

function updatePlaybackSessionRecord(
  id: PlaybackSessionId,
  updater: PlaybackSessionUpdater
): void {
  // TanStack DB's draft type is narrower than this validated nested schema,
  // so keep the cast at the collection boundary and preserve the method binding.
  const updateRecord =
    playbackSessionsCollection.update as unknown as PlaybackSessionRecordUpdate;
  updateRecord.call(playbackSessionsCollection, id, updater);
}

/**
 * FX configs a Node graph holds. A bypassed or unwired FX node never reaches
 * a lane, so the derived channels alone would let its NAM model be deleted.
 */
function collectGraphEffects(
  graph: NodeGraph | null | undefined
): EffectConfig[] {
  if (getNodeGraphReadOnlyVersion(graph) !== null) {
    return [];
  }
  return (
    graph?.nodes.flatMap((node) =>
      EFFECT_NODE_TYPES.some((type) => type === node.type) &&
      "effect" in node.data
        ? [node.data.effect as EffectConfig]
        : []
    ) ?? []
  );
}

function collectSessionNamModelIds(
  session: PlaybackSessionRecord | undefined
): Set<string> {
  // A retired record kept for a later migration run loads unvalidated.
  const channels = Array.isArray(session?.channels) ? session.channels : [];
  return new Set([
    ...channels.flatMap((channel) =>
      Array.isArray(channel?.effects)
        ? [...collectLocalNamModelIds(channel.effects)]
        : []
    ),
    ...collectLocalNamModelIds(collectGraphEffects(session?.graph)),
  ]);
}

/**
 * Local NAM models of the Node patch this tab holds: the ones it loaded at
 * startup, wrote, or kept in its editor and history. Another tab's patch
 * reaches this one only through storage, and this tab's next write can
 * replace that record, but the models it added are not this tab's to
 * delete: they may still be on that tab's canvas.
 */
const heldNodeNamModelIds = new Set<string>();

function holdNodeNamModels(modelIds: Iterable<string>): void {
  for (const modelId of modelIds) {
    heldNodeNamModelIds.add(modelId);
  }
}

/** The models a write replacing `session` may release. */
function collectReleasableNamModelIds(
  session: PlaybackSessionRecord | undefined
): Set<string> {
  const modelIds = collectSessionNamModelIds(session);
  if (session?.id !== "node") {
    return modelIds;
  }
  return new Set(
    [...modelIds].filter((modelId) => heldNodeNamModelIds.has(modelId))
  );
}

const graphNamModelIds = new WeakMap<NodeGraph, Set<string>>();

function collectGraphNamModelIds(graph: NodeGraph): Set<string> {
  let ids = graphNamModelIds.get(graph);
  if (!ids) {
    ids = collectLocalNamModelIds(collectGraphEffects(graph));
    graphNamModelIds.set(graph, ids);
  }
  return ids;
}

function collectRetainedNamModelIds(
  state: NodeStoreState = nodeStore.state
): Set<string> {
  return new Set(
    [...getRetainedNodeGraphs(state)].flatMap((graph) => [
      ...collectGraphNamModelIds(graph),
    ])
  );
}

function collectReferencedNamModelIds(): Set<string> {
  return new Set([
    ...collectRetainedNamModelIds(),
    ...[...playbackSessionsCollection.state.values()].flatMap((session) => [
      ...collectSessionNamModelIds(session),
    ]),
  ]);
}

function scheduleNamModelCleanup(candidates: Iterable<string>): void {
  const pending = [...new Set(candidates)];
  if (pending.length === 0) {
    return;
  }
  queueMicrotask(() => {
    // This release cannot determine all references in a future graph.
    if (getNodeSessionReadOnlyVersion() !== null) {
      return;
    }
    deleteUnreferencedNamModels(pending, collectReferencedNamModelIds()).catch(
      (error) =>
        console.warn(
          "[playback-sessions] Could not garbage-collect local NAM models",
          error
        )
    );
  });
}

// History eviction and reset can release models without changing a session.
let observedNodeState = nodeStore.state;
/** False while another tab's patch replaces the editor's history. */
let releasingDroppedNodeHistory = true;
holdNodeNamModels(collectRetainedNamModelIds(observedNodeState));
nodeStore.subscribe((state) => {
  const previous = observedNodeState;
  observedNodeState = state;
  if (previous.graph === state.graph && previous.history === state.history) {
    return;
  }
  holdNodeNamModels(collectRetainedNamModelIds(state));
  if (releasingDroppedNodeHistory) {
    scheduleNamModelCleanup(collectRetainedNamModelIds(previous));
  }
});

function collectNamModels(
  effects: readonly EffectConfig[]
): Extract<EffectConfig, { type: "neuralAmp" }>[] {
  const models: Extract<EffectConfig, { type: "neuralAmp" }>[] = [];
  visitEffectTree(effects, (effect) => {
    if (effect.type === "neuralAmp") {
      models.push(effect);
    }
  });
  return models;
}

async function externalizeChannelNamModels(
  originalEffects: readonly EffectConfig[]
): Promise<EffectConfig[]> {
  const effects = [...originalEffects];
  const externalized = await Promise.all(
    collectNamModels(effects).map(async (model) => {
      const { modelData } = model;
      if (!modelData) {
        if (model.modelId?.startsWith("local-nam:")) {
          await getNamModel(model.modelId).catch(() => null);
        }
        return null;
      }
      const modelId = model.modelId?.startsWith("local-nam:")
        ? model.modelId
        : createLocalNamModelId();
      try {
        await saveNamModel(modelId, modelData);
        return { model, modelId };
      } catch (error) {
        console.warn(
          `[playback-sessions] Could not externalize NAM model ${model.modelName ?? model.id}`,
          error
        );
        return null;
      }
    })
  );
  return externalized.reduce<EffectConfig[]>((updatedEffects, result) => {
    if (!result) {
      return updatedEffects;
    }
    return updateEffectInTree(
      updatedEffects,
      result.model.id,
      (effect) =>
        ({
          ...effect,
          modelData: null,
          modelId: result.modelId,
        }) as EffectConfig
    );
  }, effects);
}

/**
 * Loads the models FX nodes that reach no lane hold, so wiring one later
 * finds its bytes: the audio adapter reads local models from the cache.
 */
async function hydrateGraphNamModels(): Promise<void> {
  await hydrateNodeGraphNamModels(
    [...playbackSessionsCollection.state.values()].map(
      (session) => session.graph
    )
  );
}

/** Loads the local NAM models `graphs` hold into the model cache. */
export async function hydrateNodeGraphNamModels(
  graphs: readonly (NodeGraph | null | undefined)[]
): Promise<void> {
  const modelIds = graphs.flatMap((graph) => [
    ...collectLocalNamModelIds(collectGraphEffects(graph)),
  ]);
  await Promise.all(
    [...new Set(modelIds)].map((modelId) =>
      getNamModel(modelId).catch(() => null)
    )
  );
}

function externalizeStoredNamModels() {
  const channels = [...playbackSessionsCollection.state.values()].flatMap(
    (session) =>
      // A retired record left for a later migration run cannot be updated.
      PLAYBACK_SESSION_IDS.includes(session.id) &&
      getNodeGraphReadOnlyVersion(session.graph) === null
        ? session.channels.map((channel) => ({
            channel,
            sessionId: session.id,
          }))
        : []
  );
  return Promise.all(
    channels.map(async ({ channel, sessionId }) => {
      const effects = await externalizeChannelNamModels(channel.effects);
      return { channel, effects, sessionId };
    })
  );
}

function applyStoredNamModels(
  updates: Awaited<ReturnType<typeof externalizeStoredNamModels>>
): void {
  for (const { channel, effects, sessionId } of updates) {
    if (effects.some((effect, index) => effect !== channel.effects[index])) {
      if (sessionId === "node") {
        holdNodeNamModels(collectLocalNamModelIds(effects));
      }
      updatePlaybackChannel(sessionId, channel.id, (draft) => {
        draft.effects = effects;
      });
    }
  }
}

/** Persist each preparation step as one storage write, or roll all its rows back. */
async function persistSessionPreparation(write: () => void): Promise<void> {
  const transaction = createTransaction({
    mutationFn: ({ transaction: pending }) =>
      playbackSessionsCollection.utils.acceptMutations(pending),
  });
  try {
    transaction.mutate(write);
  } catch (error) {
    transaction.rollback();
    throw error;
  }
  await transaction.when("settled");
}

let stopWatchingLegacyWrites: (() => void) | null = null;

/**
 * Stops the cross-tab Multiple listeners that `initializePlaybackSessions`
 * starts, so a test can write Multiple records without them converting.
 */
export function stopLegacyMultipleListeners(): void {
  stopWatchingLegacyWrites?.();
  stopWatchingLegacyWrites = null;
}

/**
 * Applies stored-session policy, including explicit Settings Reset. Page/view
 * callers use preparePlaybackSessions in initialize.ts to share this work once.
 */
export async function initializePlaybackSessions(): Promise<void> {
  await Promise.all([
    playbackSessionsCollection.stateWhenReady(),
    radiosCollection.stateWhenReady(),
    settingsCollection.stateWhenReady(),
    sessionRadiosCollection.stateWhenReady(),
  ]);

  // Before any update: a stale "multiple" record would fail validation.
  const legacyCollections = {
    radios: radiosCollection,
    sessionRadios: sessionRadiosCollection,
    sessions: playbackSessionsCollection,
  };
  const hasStoredNodeGraph = Boolean(
    playbackSessionsCollection.state.get("node")?.graph
  );
  const settings = settingsCollection.state.get(SETTINGS_ID);
  const shouldRestore = settings?.player.restoreStateOnLoad !== false;
  const discardedModelIds = shouldRestore
    ? []
    : [...collectReferencedNamModelIds()];
  stopWatchingLegacyWrites ??= watchLegacyMultipleWrites(legacyCollections);
  // Move inline bytes to IndexedDB before a write that adds sessions or grows
  // a migrated graph. Persist their removal with that write so quota can recover.
  const modelUpdates = shouldRestore ? await externalizeStoredNamModels() : [];
  await persistSessionPreparation(() => {
    migrateMultipleSession(legacyCollections);
    // Upgrade stored v1 graphs before any validated session update.
    migrateNodeGraphSession(playbackSessionsCollection);
    applyStoredNamModels(modelUpdates);
    if (!shouldRestore) {
      // Only this tab loads. The others keep what is on their decks.
      forgetDesk();
      upsertSession(buildSingleSessionFromLegacyState());
      // Playback starts paused; disabling restoration must not erase a patch.
      if (!hasStoredNodeGraph) {
        upsertSession(buildDefaultNodeSession());
      }
      upsertSession(buildDjSessionFromLegacyState());
    } else if (playbackSessionsCollection.state.size === 0) {
      upsertSession(buildSingleSessionFromLegacy());
      upsertSession(buildDefaultNodeSession());
      upsertSession(buildDjSessionFromLegacy());
    } else {
      if (!playbackSessionsCollection.state.has("single")) {
        upsertSession(buildSingleSessionFromLegacy());
      }
      if (!playbackSessionsCollection.state.has("node")) {
        upsertSession(buildDefaultNodeSession());
      }
      if (!playbackSessionsCollection.state.has("dj")) {
        upsertSession(buildDjSessionFromLegacy());
      }
    }

    const activeMode = normalizePlayerMode(settings?.player.mode);
    const activeSession = playbackSessionsCollection.state.get(activeMode);
    if (activeSession) {
      try {
        updatePlaybackSessionRecord(activeMode, (draft) => {
          draft.masterVolume ??= 1;
        });
      } catch (error) {
        // A patch the v2 step kept unread, for want of a backup, fails it.
        console.warn("[playback-sessions] Could not touch the session", error);
      }
    }
  });

  // Only committed preparation can release models or declare the page ready.
  holdNodeNamModels(collectSessionNamModelIds(getPlaybackSession("node")));
  scheduleNamModelCleanup(discardedModelIds);
  if (shouldRestore) {
    await hydrateGraphNamModels();
  }
  restoreNodeSessionRadios();
}

export function getPlaybackSession(
  id: PlaybackSessionId
): PlaybackSessionRecord | undefined {
  return playbackSessionsCollection.state.get(id);
}

/** Stored graphs load without schema validation, including future versions. */
export function getNodeSessionReadOnlyVersion(): number | null {
  return getNodeGraphReadOnlyVersion(getPlaybackSession("node")?.graph);
}

export function updatePlaybackSession(
  id: PlaybackSessionId,
  updater: PlaybackSessionUpdater,
  paced = false
): void {
  if (!paced) {
    flushPlaybackSessionWrites();
  }
  const existing = getPlaybackSession(id);
  if (
    existing &&
    !(id === "node" && getNodeSessionReadOnlyVersion() !== null)
  ) {
    const previousModelIds = collectReleasableNamModelIds(existing);
    updatePlaybackSessionRecord(id, updater);
    scheduleNamModelCleanup(previousModelIds);
    const graph = id === "node" ? getPlaybackSession("node")?.graph : null;
    if (graph && graph !== existing.graph) {
      registerNodeSessionRadios(graph, existing.graph, true);
    }
  }
}

export function deletePlaybackSession(id: PlaybackSessionId): void {
  flushPlaybackSessionWrites();
  const existing = getPlaybackSession(id);
  if (!existing) {
    return;
  }
  const previousModelIds = collectReleasableNamModelIds(existing);
  playbackSessionsCollection.delete(id);
  scheduleNamModelCleanup(previousModelIds);
}

export function getPlaybackChannel(
  sessionId: PlaybackSessionId,
  channelId: string
): PlaybackChannelRecord | undefined {
  return getPlaybackSession(sessionId)?.channels.find(
    (channel) => channel.id === channelId
  );
}

export function updatePlaybackChannel(
  sessionId: PlaybackSessionId,
  channelId: string,
  updater: (draft: PlaybackChannelRecord) => void
): void {
  updatePlaybackSession(sessionId, (draft) => {
    const channel = draft.channels.find((entry) => entry.id === channelId);
    if (channel) {
      updater(channel);
    }
  });
}

export function upsertPlaybackChannel(
  sessionId: PlaybackSessionId,
  channel: PlaybackChannelRecord
): void {
  updatePlaybackSession(sessionId, (draft) => {
    const existingIndex = draft.channels.findIndex(
      (entry) => entry.id === channel.id
    );
    if (existingIndex !== -1) {
      draft.channels[existingIndex] = channel;
      return;
    }
    draft.channels.push(channel);
  });
}

export function removePlaybackChannel(
  sessionId: PlaybackSessionId,
  channelId: string
): void {
  updatePlaybackSession(sessionId, (draft) => {
    draft.channels = draft.channels.filter(
      (channel) => channel.id !== channelId
    );
    if (draft.activeChannelId === channelId) {
      draft.activeChannelId = null;
    }
  });
}

export function setPlaybackSessionActiveChannel(
  sessionId: PlaybackSessionId,
  channelId: string | null
): void {
  updatePlaybackSession(sessionId, (draft) => {
    draft.activeChannelId = channelId;
  });
}

export function setPlaybackSessionTempo(
  sessionId: PlaybackSessionId,
  tempo: number
): void {
  updatePlaybackSession(sessionId, (draft) => {
    draft.tempo = normalizeTempoBpm(tempo);
  });
}

/**
 * Channel id of the lane a Node-mode source node plays on. The managed sound
 * id is then `node:n:<nodeId>`, which the graph compiler also emits.
 */
export function getNodeChannelId(nodeId: string): string {
  return `n:${nodeId}`;
}
