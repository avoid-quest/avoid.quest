import {
  formatMidiBindingKey,
  parseMidiMessage as parseKitMidiMessage,
} from "@avoid.quest/audio/midi";

import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import { isEffectContainer } from "@/lib/audio/dsp/routing/effect-tree";
import type { ChannelEffects } from "@/lib/channel-effects";
import type { DeckId } from "@/lib/dj-deck";

import { collectEffectIds, createEffectMidiActions } from "./effect-actions";
import type { EffectChangeFactory } from "./effect-actions";
import { publishModulationMidi, resetModulationMidi } from "./modulation-input";
import { getMidiPresetById } from "./presets";
import { applyTransform, DEFAULT_TRANSFORM } from "./types";
import type {
  MidiAction,
  MidiDeviceInfo,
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

export type MidiBrowserInput = {
  device: MidiDeviceInfo;
  subscribe: (listener: (data: Uint8Array) => void) => () => void;
};

export type MidiBrowserAccess = {
  inputs: () => readonly MidiBrowserInput[];
  subscribeStateChange: (listener: () => void) => () => void;
};

export type MidiBrowserAdapter = {
  cancelFrame: (frameId: number) => void;
  isSupported: () => boolean;
  now: () => number;
  requestAccess: () => Promise<MidiBrowserAccess>;
  requestFrame: (callback: () => void) => number;
  subscribePermission: (
    listener: (permission: "denied" | "granted" | "prompt") => void
  ) => () => void;
};

export type MidiActionDescriptor = Omit<MidiAction, "dispatch">;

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
const MIDI_BUTTON_DEBOUNCE_MS = 50;
const MIDI_CONTINUOUS_COALESCE_MS = 33;

type ParsedMidiMessage = {
  channel: number;
  control: number;
  isNoteOff: boolean;
  rawValue: number;
  type: MidiMapping["type"];
};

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

function parseMidiMessage(data: Uint8Array): ParsedMidiMessage | null {
  const parsed = parseKitMidiMessage(data);
  if (!parsed) {
    return null;
  }
  return {
    channel: parsed.channel,
    control: parsed.control,
    isNoteOff: parsed.type === "note-off",
    rawValue: parsed.rawValue,
    type: parsed.type === "cc" ? "cc" : "note",
  };
}

function bindingKey(
  scope: MidiScope,
  { channel, control, type }: Pick<MidiMapping, "channel" | "control" | "type">
) {
  return formatMidiBindingKey(
    scope,
    channel,
    control,
    type === "cc" ? "cc" : "note-on"
  );
}

type MidiScope = "dj" | "node";

/** Node targets move node params in Node mode; the rest are DJ controls. */
function mappingScope(targetId: MidiTargetId): MidiScope {
  return targetId.startsWith(NODE_TARGET_PREFIX) ? "node" : "dj";
}

/**
 * Mappings by mode and control. A control drives one target per mode (the
 * latest learned), so learning it for a node param leaves its DJ mapping
 * working in DJ mode.
 */
function indexMappingsByKey(
  mappings: readonly MidiMapping[]
): Map<string, MidiMapping> {
  return new Map(
    mappings.map(
      (mapping) =>
        [bindingKey(mappingScope(mapping.targetId), mapping), mapping] as const
    )
  );
}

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
        ...(mapping.transform ? { transform: mapping.transform } : {}),
      } as MidiMapping;
    })
    .filter((mapping): mapping is MidiMapping => mapping !== null);
  return {
    state: { ...stored.state, mappings },
    version: 2,
  };
}

export function createMidiControl({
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
  let mappingsByKey = indexMappingsByKey(mappings);
  const listeners = new Set<() => void>();
  const targetSnapshots = new Map<MidiTargetId, MidiTargetSnapshot>();
  const targetListeners = new Map<MidiTargetId, Set<() => void>>();
  const getTargetSnapshot = (targetId: MidiTargetId): MidiTargetSnapshot => {
    const current = targetSnapshots.get(targetId);
    const mapping = mappingsByTarget.get(targetId);
    const isLearning = learningTarget === targetId;
    if (
      current &&
      current.mapping === mapping &&
      current.isLearning === isLearning
    ) {
      return current;
    }
    const next = { isLearning, mapping };
    targetSnapshots.set(targetId, next);
    return next;
  };
  const actions = new Map(
    staticActions.map((action) => [action.targetId, action] as const)
  );
  let actionDescriptors = staticActions.map(
    ({ dispatch: _, ...action }) => action
  );
  const effectBindings = new Map<DeckId, EffectBinding>();
  const actionSources = new Set<ActionSource>();
  const lastButtonDispatch = new Map<MidiTargetId, number>();
  const inputCleanups = new Set<() => void>();
  const pendingValues = new Map<MidiTargetId, number>();
  let accessCleanup: (() => void) | null = null;
  let access: MidiBrowserAccess | null = null;
  let connectRevision = 0;
  let devices: readonly MidiDeviceInfo[] = [];
  let djActive = false;
  let nodeActive = false;
  let error: Error | null = null;
  let effectDispatchRevision = 0;
  let frameId: number | null = null;
  let learningTarget: MidiTargetId | null = null;
  let lastCcDispatchTime = 0;
  let lifecycleRevision = 0;
  let permissionCleanup: (() => void) | null = null;
  let status: MidiControlSnapshot["status"] = browser.isSupported()
    ? "prompt"
    : "unsupported";
  let snapshot: MidiControlSnapshot;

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
  const notify = () => {
    rebuildSnapshot();
    for (const [targetId, subscribers] of targetListeners) {
      const previous = targetSnapshots.get(targetId);
      if (getTargetSnapshot(targetId) !== previous) {
        for (const listener of subscribers) {
          listener();
        }
      }
    }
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
    if (frameId !== null) {
      browser.cancelFrame(frameId);
      frameId = null;
    }
    pendingValues.clear();
  };

  const rebuildMappings = () => {
    mappingsByTarget = new Map(
      mappings.map((mapping) => [mapping.targetId, mapping] as const)
    );
    mappingsByKey = indexMappingsByKey(mappings);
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
      ({ dispatch: _, ...action }) => action
    );
    if (JSON.stringify(nextDescriptors) !== JSON.stringify(actionDescriptors)) {
      actionDescriptors = nextDescriptors;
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

  const dispatchPending = () => {
    frameId = null;
    const now = browser.now();
    if (now - lastCcDispatchTime < MIDI_CONTINUOUS_COALESCE_MS) {
      if (pendingValues.size > 0) {
        frameId = browser.requestFrame(dispatchPending);
      }
      return;
    }
    lastCcDispatchTime = now;
    for (const [targetId, value] of pendingValues) {
      actions.get(targetId)?.dispatch(value);
    }
    pendingValues.clear();
  };

  const learnFromMessage = (message: ParsedMidiMessage) => {
    if (!learningTarget) {
      return false;
    }
    cancelPendingDispatch();
    const learned: MidiMapping = {
      channel: message.channel,
      control: message.control,
      targetId: learningTarget,
      type: message.type,
    };
    // One target per control per mode: the control's previous target in
    // this mode loses it rather than lingering shadowed.
    const scope = mappingScope(learningTarget);
    const key = bindingKey(scope, learned);
    mappings = [
      ...mappings.filter(
        (mapping) =>
          mapping.targetId !== learningTarget &&
          bindingKey(mappingScope(mapping.targetId), mapping) !== key
      ),
      learned,
    ];
    learningTarget = null;
    persisted.activePresetId = null;
    rebuildMappings();
    persist();
    notify();
    return true;
  };

  const dispatchButton = (
    action: MidiAction,
    targetId: MidiTargetId,
    message: ParsedMidiMessage,
    value: number
  ) => {
    if (action.type !== "button") {
      return false;
    }
    if (message.isNoteOff || message.rawValue === 0) {
      return true;
    }
    const now = browser.now();
    const last = lastButtonDispatch.get(targetId);
    if (last === undefined || now - last > MIDI_BUTTON_DEBOUNCE_MS) {
      lastButtonDispatch.set(targetId, now);
      action.dispatch(value);
    }
    return true;
  };

  /**
   * The mappings a message drives: node targets only while Node mode is up,
   * every other target only while DJ mode is.
   */
  const activeMappings = (message: ParsedMidiMessage): MidiMapping[] => {
    const scopes: MidiScope[] = [
      ...(djActive ? (["dj"] as const) : []),
      ...(nodeActive ? (["node"] as const) : []),
    ];
    return scopes.flatMap((scope) => {
      const mapping = mappingsByKey.get(bindingKey(scope, message));
      return mapping ? [mapping] : [];
    });
  };

  const dispatchMapping = (
    mapping: MidiMapping,
    message: ParsedMidiMessage
  ) => {
    const action = actions.get(mapping.targetId);
    if (!action) {
      return;
    }
    const value = applyTransform(
      message.rawValue / 127,
      mapping.transform ?? {}
    );
    if (dispatchButton(action, mapping.targetId, message, value)) {
      return;
    }
    pendingValues.set(mapping.targetId, value);
    frameId ??= browser.requestFrame(dispatchPending);
  };

  const handleMessage = (data: Uint8Array) => {
    const message = parseMidiMessage(data);
    if (!message) {
      return;
    }
    if (persisted.enabled && nodeActive) {
      publishModulationMidi(data);
    }
    if (learnFromMessage(message)) {
      return;
    }
    if (!persisted.enabled) {
      return;
    }
    for (const mapping of activeMappings(message)) {
      dispatchMapping(mapping, message);
    }
  };

  const attachInputs = () => {
    resetModulationMidi();
    for (const cleanup of inputCleanups) {
      cleanup();
    }
    inputCleanups.clear();
    devices = access?.inputs().map((input) => input.device) ?? [];
    for (const input of access?.inputs() ?? []) {
      inputCleanups.add(input.subscribe(handleMessage));
    }
    notify();
  };

  const isStaleConnect = (lifecycle: number, revision: number) =>
    lifecycleRevision !== lifecycle || connectRevision !== revision;

  const control = {
    activateDj(): () => void {
      djActive = true;
      notify();
      return () => {
        cancelPendingDispatch();
        djActive = false;
        notify();
      };
    },
    /**
     * Node mode is up: `node:` mappings move node params until the returned
     * cleanup runs.
     */
    activateNode(): () => void {
      nodeActive = true;
      notify();
      return () => {
        cancelPendingDispatch();
        nodeActive = false;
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
          notify();
          return;
        }
        case "stop-learn": {
          learningTarget = null;
          notify();
          return;
        }
        case "set-enabled": {
          if (!change.enabled) {
            cancelPendingDispatch();
            resetModulationMidi();
          }
          persisted.enabled = change.enabled;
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
          const restored = change.mappings.filter(
            (mapping) =>
              !(
                mappingsByTarget.has(mapping.targetId) ||
                mappingsByKey.has(
                  bindingKey(mappingScope(mapping.targetId), mapping)
                )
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
      lastButtonDispatch.clear();
      lastCcDispatchTime = 0;
      permissionCleanup?.();
      permissionCleanup = null;
      accessCleanup?.();
      accessCleanup = null;
      for (const cleanup of inputCleanups) {
        cleanup();
      }
      inputCleanups.clear();
      access = null;
      devices = [];
      djActive = false;
      nodeActive = false;
      learningTarget = null;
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
      notify();
      try {
        const requestedAccess = access ?? (await browser.requestAccess());
        if (isStaleConnect(lifecycle, revision)) {
          return snapshot;
        }
        access = requestedAccess;
        if (!accessCleanup) {
          const cleanup = access.subscribeStateChange(() => {
            if (lifecycleRevision === lifecycle && access === requestedAccess) {
              attachInputs();
            }
          });
          if (isStaleConnect(lifecycle, revision)) {
            cleanup();
            return snapshot;
          }
          accessCleanup = cleanup;
        }
        status = "connected";
        error = null;
        attachInputs();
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
}

export type MidiControl = ReturnType<typeof createMidiControl>;
