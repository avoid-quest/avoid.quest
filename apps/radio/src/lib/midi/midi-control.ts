import {
  createMidiController,
  formatMidiBindingKey,
  MIDI_BINDING_SCHEMA_VERSION,
  parseMidiMessage,
} from "@avoid.quest/media/midi";
import type {
  MidiAccessLike,
  MidiBinding,
  MidiDeviceInfo,
  MidiDispatchEvent,
} from "@avoid.quest/media/midi";
import { isEffectContainer } from "@avoid.quest/media/opendaw";
import { Effect } from "effect";

import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import type { ChannelEffects } from "@/lib/channel-effects";
import type { DeckId } from "@/lib/dj-deck";

import { collectEffectIds, createEffectMidiActions } from "./effect-actions";
import type { EffectChangeFactory } from "./effect-actions";
import { publishModulationMidi, resetModulationMidi } from "./modulation-input";
import { getMidiPresetById } from "./presets";
import { DEFAULT_TRANSFORM } from "./types";
import type {
  MidiAction,
  MidiMapping,
  MidiTargetId,
  MidiTransform,
} from "./types";

type PersistedMidiControlState = {
  activePresetId: string | null;
  enabled: boolean;
  mappings: MidiMapping[];
};

export type PersistedMidiControl = {
  state: PersistedMidiControlState;
  version: number;
};

export type MidiMappingPersistence = {
  read: () => PersistedMidiControl | null;
  write: (value: PersistedMidiControl) => void;
};

export type MidiBrowserAdapter = {
  isSupported: () => boolean;
  requestAccess: () => Promise<MidiAccessLike>;
  subscribePermission: (
    listener: (permission: "denied" | "granted" | "prompt") => void
  ) => () => void;
};

export type MidiActionDescriptor = Omit<MidiAction, "dispatch" | "knob">;

export type MidiControlSnapshot = {
  actions: readonly MidiActionDescriptor[];
  activePresetId: string | null;
  devices: readonly MidiDeviceInfo[];
  djActive: boolean;
  enabled: boolean;
  error: Error | null;
  learningTarget: MidiTargetId | null;
  mappings: readonly MidiMapping[];
  mappingsByTarget: ReadonlyMap<MidiTargetId, MidiMapping>;
  nodeActive: boolean;
  status:
    | "connected"
    | "connecting"
    | "denied"
    | "error"
    | "granted"
    | "prompt"
    | "unsupported";
};

export type MidiTargetSnapshot = {
  mapping: MidiMapping | undefined;
  isLearning: boolean;
  /** The value where its knob stands, while that hasn't met the one there is. */
  ghostValue: number | undefined;
};

export type MidiControlChange =
  | {
      type: "update-transform";
      targetId: MidiTargetId;
      patch: Partial<MidiTransform>;
    }
  | {
      type: "start-learn";
      targetId: MidiTargetId;
    }
  | {
      type: "set-enabled";
      enabled: boolean;
    }
  | {
      type: "stop-learn";
    }
  | {
      type: "remove-mapping";
      targetId: MidiTargetId;
    }
  | {
      type: "load-preset";
      presetId: string;
    }
  | {
      type: "clear-mappings";
    }
  | {
      /** Brings back mappings an effect removal dropped, e.g. on Undo. */
      type: "restore-mappings";
      mappings: readonly MidiMapping[];
    };

type CreateMidiControlOptions = {
  browser: MidiBrowserAdapter;
  effects?: Pick<ChannelEffects, "change">;
  persistence: MidiMappingPersistence;
  staticActions: readonly MidiAction[];
};

type EffectBinding = {
  actions: MidiAction[];
  deckId: DeckId;
  disposed: boolean;
  pending: Promise<void>;
  queuedContinuous: Map<MidiTargetId, QueuedEffectChange>;
  revision: number;
  tree: readonly EffectConfig[];
  structureKey: string;
};

type QueuedEffectChange = {
  coalesceKey?: MidiTargetId;
  dispatchRevision: number;
  factory: EffectChangeFactory;
};

/** Actions another module owns and replaces wholesale, e.g. node params. */
type ActionSource = { actions: readonly MidiAction[] };

/** Node mode's targets: `node:<nodeId>:<paramKey>`. */
export const NODE_TARGET_PREFIX = "node:";

const LEGACY_TARGET_IDS: Record<string, string> = {
  crossfader: "mixer:crossfader",
  "deck-a:effect-drywet": "deck-a:effects-drywet",
  "deck-a:pause": "",
  "deck-a:pitch": "deck-a:speed",
  "deck-a:play": "deck-a:play-pause",
  "deck-b:effect-drywet": "deck-b:effects-drywet",
  "deck-b:pause": "",
  "deck-b:pitch": "deck-b:speed",
  "deck-b:play": "deck-b:play-pause",
  "headphone-volume": "mixer:headphone-volume",
  "master-volume": "mixer:master-volume",
};

function effectStructure(tree: readonly EffectConfig[]): unknown {
  return tree.map((effect) => ({
    chains: isEffectContainer(effect)
      ? effect.chains.map((chain) => ({
          effects: effectStructure(chain.effects),
          id: chain.id,
          name: chain.name,
        }))
      : undefined,
    id: effect.id,
    type: effect.type,
  }));
}

type MidiScope = "dj" | "node";

/** Node targets move node params in Node mode; the rest are DJ controls. */
function mappingScope(targetId: MidiTargetId): MidiScope {
  return targetId.startsWith(NODE_TARGET_PREFIX) ? "node" : "dj";
}

const messageTypeOf = ({ type }: MidiMapping) =>
  type === "cc" ? "cc" : "note-on";

/** A control drives one target per mode, so a knob can have both a DJ and a Node mapping. */
const controlKey = (mapping: MidiMapping) =>
  formatMidiBindingKey(
    mappingScope(mapping.targetId),
    mapping.channel,
    mapping.control,
    messageTypeOf(mapping)
  );

const toMapping = ({
  channel,
  control,
  messageType,
  sends,
  targetId,
  transform,
}: MidiBinding): MidiMapping => ({
  channel,
  control,
  targetId,
  type: messageType === "cc" ? "cc" : "note",
  ...(sends ? { sends } : {}),
  ...(transform ? { transform: { ...DEFAULT_TRANSFORM, ...transform } } : {}),
});

function migratePersistedControl(
  stored: PersistedMidiControl
): PersistedMidiControl {
  if (stored.version >= 2) {
    return stored;
  }
  const mappings = (
    Array.isArray(stored.state.mappings)
      ? (stored.state.mappings as unknown as Record<string, unknown>[])
      : []
  )
    .map((mapping) => {
      const legacyId = String(mapping.actionId ?? mapping.targetId ?? "");
      const targetId = LEGACY_TARGET_IDS[legacyId] ?? legacyId;
      if (!targetId) {
        return null;
      }
      return {
        channel: mapping.channel,
        control: mapping.control,
        targetId,
        type: mapping.type,
        ...(mapping.transform
          ? { transform: { ...DEFAULT_TRANSFORM, ...mapping.transform } }
          : {}),
      } as MidiMapping;
    })
    .filter((mapping): mapping is MidiMapping => mapping !== null);
  return {
    state: { ...stored.state, mappings },
    version: 2,
  };
}

const makeMidiControl = function* ({
  browser,
  effects,
  persistence,
  staticActions,
}: CreateMidiControlOptions) {
  const stored = persistence.read();
  const migrated = stored ? migratePersistedControl(stored) : null;
  if (stored && migrated && migrated !== stored) {
    persistence.write(migrated);
  }
  const persisted = migrated?.state ?? {
    activePresetId: null,
    enabled: false,
    mappings: [],
  };
  let { mappings } = persisted;
  let mappingsByTarget = new Map(
    mappings.map((mapping) => [mapping.targetId, mapping] as const)
  );
  const listeners = new Set<() => void>();
  const targetSnapshots = new Map<MidiTargetId, MidiTargetSnapshot>();
  const targetListeners = new Map<MidiTargetId, Set<() => void>>();
  const getTargetSnapshot = (targetId: MidiTargetId): MidiTargetSnapshot => {
    const current = targetSnapshots.get(targetId);
    const mapping = mappingsByTarget.get(targetId);
    const isLearning = learningTarget === targetId;
    const travel = midi.getWaiting(targetId);
    const ghostValue =
      travel === undefined
        ? undefined
        : actions.get(targetId)?.knob?.mapping.y(travel);
    if (
      current &&
      current.mapping === mapping &&
      current.isLearning === isLearning &&
      current.ghostValue === ghostValue
    ) {
      return current;
    }
    const next = { ghostValue, isLearning, mapping };
    targetSnapshots.set(targetId, next);
    return next;
  };
  const actions = new Map(
    staticActions.map((action) => [action.targetId, action] as const)
  );
  let actionDescriptors = staticActions.map(
    ({ dispatch: _, knob: __, ...action }) => action
  );
  const effectBindings = new Map<DeckId, EffectBinding>();
  const actionSources = new Set<ActionSource>();
  let access: MidiAccessLike | null = null;
  let connectRevision = 0;
  let devices: readonly MidiDeviceInfo[] = [];
  let djActive = false;
  let nodeActive = false;
  let error: Error | null = null;
  let effectDispatchRevision = 0;
  let learningTarget: MidiTargetId | null = null;
  let lifecycleRevision = 0;
  let permissionCleanup: (() => void) | null = null;
  let status: MidiControlSnapshot["status"] = browser.isSupported()
    ? "prompt"
    : "unsupported";
  let snapshot: MidiControlSnapshot;

  const dispatch = ({ binding, value }: MidiDispatchEvent) =>
    actions.get(binding.targetId)?.dispatch(value);
  const midi = yield* createMidiController({
    getValue: ({ targetId }) => {
      const knob = actions.get(targetId)?.knob;
      const value = knob?.now();
      return value === undefined ? undefined : knob?.mapping.x(value);
    },
    onButton: dispatch,
    onChange: () => {
      syncDevices();
      notifyTargets();
    },
    onContinuous: dispatch,
    onMessage: (data) => {
      if (persisted.enabled && nodeActive && parseMidiMessage(data)) {
        publishModulationMidi(Uint8Array.from(data));
      }
    },
    scopes: [],
  });
  const kindOf = (targetId: MidiTargetId) =>
    actions.get(targetId)?.type ?? "continuous";
  const syncBindings = () =>
    midi.setBindings(
      mappings.map((mapping) => ({
        actionKind: kindOf(mapping.targetId),
        channel: mapping.channel,
        control: mapping.control,
        messageType: messageTypeOf(mapping),
        scope: mappingScope(mapping.targetId),
        sends: mapping.sends,
        targetId: mapping.targetId,
        transform: mapping.transform,
        version: MIDI_BINDING_SCHEMA_VERSION,
      }))
    );
  const syncScopes = () =>
    midi.setScopes([
      ...(persisted.enabled && djActive ? ["dj"] : []),
      ...(persisted.enabled && nodeActive ? ["node"] : []),
    ]);

  const rebuildSnapshot = () => {
    snapshot = {
      actions: actionDescriptors,
      activePresetId: persisted.activePresetId,
      devices,
      djActive,
      enabled: persisted.enabled,
      error,
      learningTarget,
      mappings,
      mappingsByTarget,
      nodeActive,
      status,
    };
  };
  const notifyTargets = () => {
    for (const [targetId, subscribers] of targetListeners) {
      const previous = targetSnapshots.get(targetId);
      if (getTargetSnapshot(targetId) !== previous) {
        for (const listener of subscribers) {
          listener();
        }
      }
    }
  };
  const notify = () => {
    rebuildSnapshot();
    notifyTargets();
    for (const listener of listeners) {
      listener();
    }
  };
  rebuildSnapshot();

  const persist = () => {
    persisted.mappings = mappings;
    persistence.write({ state: persisted, version: 2 });
  };

  const cancelPendingDispatch = () => {
    effectDispatchRevision += 1;
    for (const binding of effectBindings.values()) {
      binding.queuedContinuous.clear();
    }
  };

  const rebuildMappings = () => {
    mappingsByTarget = new Map(
      mappings.map((mapping) => [mapping.targetId, mapping] as const)
    );
    syncBindings();
  };

  const rebuildActions = () => {
    actions.clear();
    for (const action of staticActions) {
      actions.set(action.targetId, action);
    }
    for (const binding of effectBindings.values()) {
      for (const action of binding.actions) {
        actions.set(action.targetId, action);
      }
    }
    for (const source of actionSources) {
      for (const action of source.actions) {
        actions.set(action.targetId, action);
      }
    }
    const nextDescriptors = [...actions.values()].map(
      ({ dispatch: _, knob: __, ...action }) => action
    );
    if (JSON.stringify(nextDescriptors) !== JSON.stringify(actionDescriptors)) {
      actionDescriptors = nextDescriptors;
      // An action says whether its control is a button or a knob.
      syncBindings();
      notify();
    }
  };

  const removeMappingsForEffects = (effectIds: ReadonlySet<string>) => {
    if (effectIds.size === 0) {
      return;
    }
    const next = mappings.filter((mapping) => {
      for (const effectId of effectIds) {
        if (mapping.targetId.includes(`:effect:${effectId}:`)) {
          return false;
        }
      }
      return true;
    });
    if (next.length === mappings.length) {
      return;
    }
    cancelPendingDispatch();
    mappings = next;
    rebuildMappings();
    persist();
  };

  const enqueueEffectChange = (
    binding: EffectBinding,
    factory: EffectChangeFactory,
    coalesceKey?: MidiTargetId
  ) => {
    const queued = coalesceKey
      ? binding.queuedContinuous.get(coalesceKey)
      : undefined;
    if (queued) {
      queued.factory = factory;
      return;
    }
    if (!coalesceKey) {
      binding.queuedContinuous.clear();
    }
    const changeRequest: QueuedEffectChange = {
      dispatchRevision: effectDispatchRevision,
      factory,
    };
    if (coalesceKey) {
      changeRequest.coalesceKey = coalesceKey;
      binding.queuedContinuous.set(coalesceKey, changeRequest);
    }
    const lifecycle = lifecycleRevision;
    binding.pending = binding.pending
      .then(async () => {
        if (
          changeRequest.coalesceKey &&
          binding.queuedContinuous.get(changeRequest.coalesceKey) ===
            changeRequest
        ) {
          binding.queuedContinuous.delete(changeRequest.coalesceKey);
        }
        if (
          binding.disposed ||
          changeRequest.dispatchRevision !== effectDispatchRevision
        ) {
          return;
        }
        const change = changeRequest.factory(binding.tree);
        if (!change) {
          return;
        }
        if (!effects) {
          throw new Error("ChannelEffects is unavailable");
        }
        const { revision } = binding;
        const result = await effects.change(
          { channelId: binding.deckId, sessionId: "dj" },
          change
        );
        if (
          effectBindings.get(binding.deckId) !== binding ||
          binding.revision !== revision
        ) {
          return;
        }
        binding.revision += 1;
        binding.tree = result.desired.tree;
        binding.actions = createEffectMidiActions({
          change: (next, key) => enqueueEffectChange(binding, next, key),
          treeNow: () => binding.tree,
          deckId: binding.deckId,
          tree: binding.tree,
        });
        rebuildActions();
      })
      .catch((caught) => {
        if (
          lifecycleRevision !== lifecycle ||
          binding.disposed ||
          effectBindings.get(binding.deckId) !== binding
        ) {
          return;
        }
        error = caught instanceof Error ? caught : new Error(String(caught));
        notify();
      });
  };

  const learned = (binding: MidiBinding) => {
    cancelPendingDispatch();
    const mapping = toMapping(binding);
    const key = controlKey(mapping);
    mappings = [
      ...mappings.filter(
        (old) => old.targetId !== mapping.targetId && controlKey(old) !== key
      ),
      mapping,
    ];
    learningTarget = null;
    persisted.activePresetId = null;
    rebuildMappings();
    persist();
    notify();
  };

  const syncDevices = () => {
    const next = midi.getDevices();
    if (next !== devices) {
      devices = next;
      resetModulationMidi();
      notify();
    }
  };

  const isStaleConnect = (lifecycle: number, revision: number) =>
    lifecycleRevision !== lifecycle || connectRevision !== revision;

  syncBindings();

  const control = {
    activateDj(): () => void {
      djActive = true;
      syncScopes();
      notify();
      return () => {
        cancelPendingDispatch();
        djActive = false;
        syncScopes();
        notify();
      };
    },
    /**
     * Node mode is up: `node:` mappings move node params until the returned
     * cleanup runs.
     */
    activateNode(): () => void {
      nodeActive = true;
      syncScopes();
      notify();
      return () => {
        cancelPendingDispatch();
        nodeActive = false;
        syncScopes();
        resetModulationMidi();
        notify();
      };
    },
    /**
     * Registers actions that `update` replaces as a whole, e.g. every node
     * param in the patch. Mappings stay when an action goes, so an undo that
     * brings a node back brings its MIDI control back too.
     */
    bindActions() {
      const source: ActionSource = { actions: [] };
      actionSources.add(source);
      return {
        dispose() {
          if (actionSources.delete(source)) {
            rebuildActions();
          }
        },
        update(next: readonly MidiAction[]) {
          if (!actionSources.has(source)) {
            return;
          }
          source.actions = next;
          rebuildActions();
        },
      };
    },
    bindDeckEffects(deckId: DeckId) {
      const existing = effectBindings.get(deckId);
      if (existing) {
        existing.disposed = true;
      }
      const binding: EffectBinding = {
        actions: [],
        deckId,
        disposed: false,
        pending: Promise.resolve(),
        queuedContinuous: new Map(),
        revision: 0,
        structureKey: "",
        tree: [],
      };
      effectBindings.set(deckId, binding);
      return {
        dispose() {
          if (effectBindings.get(deckId) !== binding) {
            return;
          }
          binding.disposed = true;
          effectBindings.delete(deckId);
          rebuildActions();
        },
        reconcile(tree: readonly EffectConfig[]) {
          if (binding.disposed) {
            return;
          }
          binding.revision += 1;
          const previousTree = binding.tree;
          binding.tree = tree;
          const structureKey = JSON.stringify(effectStructure(tree));
          if (structureKey === binding.structureKey) {
            return;
          }
          binding.structureKey = structureKey;
          const previousIds = collectEffectIds(previousTree);
          const nextIds = collectEffectIds(tree);
          removeMappingsForEffects(
            new Set([...previousIds].filter((id) => !nextIds.has(id)))
          );
          binding.actions = createEffectMidiActions({
            change: (next, key) => enqueueEffectChange(binding, next, key),
            treeNow: () => binding.tree,
            deckId,
            tree,
          });
          rebuildActions();
        },
      };
    },
    change(change: MidiControlChange): void {
      switch (change.type) {
        case "start-learn": {
          learningTarget = change.targetId;
          midi.startLearn({
            actionKind: kindOf(change.targetId),
            onBound: learned,
            scope: mappingScope(change.targetId),
            targetId: change.targetId,
          });
          notify();
          return;
        }
        case "stop-learn": {
          learningTarget = null;
          midi.cancelLearn();
          notify();
          return;
        }
        case "set-enabled": {
          if (!change.enabled) {
            cancelPendingDispatch();
            resetModulationMidi();
          }
          persisted.enabled = change.enabled;
          syncScopes();
          persist();
          notify();
          return;
        }
        case "load-preset": {
          const preset = getMidiPresetById(change.presetId);
          if (!preset) {
            return;
          }
          cancelPendingDispatch();
          // A preset is DJ controls only: learned node params stay.
          mappings = [
            ...mappings.filter(
              (mapping) => mappingScope(mapping.targetId) === "node"
            ),
            ...preset.mappings,
          ];
          persisted.activePresetId = preset.id;
          rebuildMappings();
          persist();
          notify();
          return;
        }
        case "remove-mapping": {
          cancelPendingDispatch();
          mappings = mappings.filter(
            (mapping) => mapping.targetId !== change.targetId
          );
          persisted.activePresetId = null;
          rebuildMappings();
          persist();
          notify();
          return;
        }
        case "clear-mappings": {
          cancelPendingDispatch();
          mappings = [];
          persisted.activePresetId = null;
          rebuildMappings();
          persist();
          notify();
          return;
        }
        case "restore-mappings": {
          // A target or control learned since the removal keeps its newer
          // mapping.
          const taken = new Set(mappings.map(controlKey));
          const restored = change.mappings.filter(
            (mapping) =>
              !(
                mappingsByTarget.has(mapping.targetId) ||
                taken.has(controlKey(mapping))
              )
          );
          if (restored.length === 0) {
            return;
          }
          mappings = [...mappings, ...restored];
          rebuildMappings();
          persist();
          notify();
          return;
        }
        default: {
          break;
        }
      }
      cancelPendingDispatch();
      mappings = mappings.map((mapping) =>
        mapping.targetId === change.targetId
          ? {
              ...mapping,
              transform: {
                ...DEFAULT_TRANSFORM,
                ...mapping.transform,
                ...change.patch,
              },
            }
          : mapping
      );
      rebuildMappings();
      persist();
      notify();
    },
    cleanup(): void {
      lifecycleRevision += 1;
      connectRevision += 1;
      cancelPendingDispatch();
      permissionCleanup?.();
      permissionCleanup = null;
      djActive = false;
      nodeActive = false;
      syncScopes();
      learningTarget = null;
      midi.cancelLearn();
      midi.disconnectAccess();
      access = null;
      error = null;
      for (const binding of effectBindings.values()) {
        binding.disposed = true;
      }
      effectBindings.clear();
      actionSources.clear();
      status = browser.isSupported() ? "prompt" : "unsupported";
      rebuildActions();
      notify();
      listeners.clear();
    },
    async connect(): Promise<MidiControlSnapshot> {
      if (!browser.isSupported()) {
        status = "unsupported";
        notify();
        return snapshot;
      }
      const lifecycle = lifecycleRevision;
      connectRevision += 1;
      const revision = connectRevision;
      status = "connecting";
      // Firefox hears a controller that was plugged in again only through a new access.
      midi.disconnectAccess();
      access = null;
      notify();
      try {
        const requestedAccess = await browser.requestAccess();
        if (isStaleConnect(lifecycle, revision)) {
          return snapshot;
        }
        access = requestedAccess;
        status = "connected";
        error = null;
        midi.connectAccess(access);
        notify();
      } catch (caught) {
        if (isStaleConnect(lifecycle, revision)) {
          return snapshot;
        }
        error = caught instanceof Error ? caught : new Error(String(caught));
        status = "denied";
        devices = [];
        notify();
      }
      return snapshot;
    },
    getSnapshot: () => snapshot,
    getTargetSnapshot,
    start(): void {
      if (permissionCleanup || !browser.isSupported()) {
        return;
      }
      const lifecycle = lifecycleRevision;
      permissionCleanup = browser.subscribePermission((permission) => {
        if (lifecycleRevision !== lifecycle) {
          return;
        }
        const isConnecting = status === "connecting";
        if (status !== "connected" || permission !== "granted") {
          status = permission;
        }
        notify();
        // Allowed on an earlier visit, so the browser doesn't ask again.
        if (
          permission === "granted" &&
          persisted.enabled &&
          !(access || isConnecting)
        ) {
          void control.connect();
        }
      });
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeTarget(targetId: MidiTargetId, listener: () => void): () => void {
      getTargetSnapshot(targetId);
      const subscribers =
        targetListeners.get(targetId) ?? new Set<() => void>();
      targetListeners.set(targetId, subscribers);
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
        if (subscribers.size === 0) {
          targetListeners.delete(targetId);
        }
      };
    },
  };
  return control;
};

export const createMidiControl =
  Effect.fn("MidiControl.create")(makeMidiControl);

export type MidiControl = Effect.Success<ReturnType<typeof createMidiControl>>;
