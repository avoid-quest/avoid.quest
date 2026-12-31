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
import { Effect } from "effect";

import { isRecord, readMidiMapping } from "./midi-mapping";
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

/** As it was saved: before version 2 its mappings have another shape. */
export type StoredMidiControl = {
  state: Omit<PersistedMidiControlState, "mappings"> & { mappings: unknown };
  version: number;
};

export type MidiMappingPersistence = {
  /** From version 2 on, with its mappings checked. */
  read: () => PersistedMidiControl | StoredMidiControl | null;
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
    };

type CreateMidiControlOptions = {
  browser: MidiBrowserAdapter;
  persistence: MidiMappingPersistence;
  staticActions: readonly MidiAction[];
};

/** Actions another module owns and replaces wholesale, e.g. a deck's effects or node params. */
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

const isCurrent = (
  stored: PersistedMidiControl | StoredMidiControl
): stored is PersistedMidiControl => stored.version >= 2;

function migratePersistedControl(
  stored: PersistedMidiControl | StoredMidiControl
): PersistedMidiControl {
  if (isCurrent(stored)) {
    return stored;
  }
  const old: readonly unknown[] = Array.isArray(stored.state.mappings)
    ? stored.state.mappings
    : [];
  const mappings = old.filter(isRecord).flatMap((mapping) => {
    const legacyId = mapping.actionId ?? mapping.targetId;
    const targetId =
      typeof legacyId === "string"
        ? (LEGACY_TARGET_IDS[legacyId] ?? legacyId)
        : "";
    if (!targetId) {
      return [];
    }
    const { channel, control, transform, type } = mapping;
    return (
      readMidiMapping({
        channel,
        control,
        targetId,
        type,
        ...(transform ? { transform } : {}),
      }) ?? []
    );
  });
  return {
    state: { ...stored.state, mappings },
    version: 2,
  };
}

const makeMidiControl = function* ({
  browser,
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
  const actionSources = new Set<ActionSource>();
  let access: MidiAccessLike | null = null;
  let connectRevision = 0;
  let devices: readonly MidiDeviceInfo[] = [];
  let djActive = false;
  let nodeActive = false;
  let error: Error | null = null;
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

  /** What releases before openDAW's names call a knob, by its name now. */
  const formerNames = new Map<MidiTargetId, MidiTargetId>();
  /** Under those names, until February 2027: a tab with an older release has the same mappings. */
  const persist = () => {
    const saved = mappings.map((mapping) => ({
      ...mapping,
      targetId: formerNames.get(mapping.targetId) ?? mapping.targetId,
    }));
    // The later one of two for a knob, which was learned again under its new name.
    persisted.mappings = [
      ...new Map(saved.map((each) => [each.targetId, each])).values(),
    ];
    persistence.write({ state: persisted, version: 2 });
  };

  const rebuildMappings = () => {
    mappingsByTarget = new Map(
      mappings.map((mapping) => [mapping.targetId, mapping] as const)
    );
    syncBindings();
  };

  /** Moves the mappings of a knob to the name that it has now. */
  const followKnobs = () => {
    for (const { formerly, targetId } of actions.values()) {
      if (formerly !== undefined) {
        formerNames.set(targetId, formerly);
      }
    }
    const renamed = new Map(
      [...actions.values()].flatMap(({ formerly, targetId }) =>
        formerly !== undefined &&
        mappingsByTarget.has(formerly) &&
        !mappingsByTarget.has(targetId)
          ? [[formerly, targetId] as const]
          : []
      )
    );
    if (renamed.size > 0) {
      mappings = mappings.map((mapping) => ({
        ...mapping,
        targetId: renamed.get(mapping.targetId) ?? mapping.targetId,
      }));
      rebuildMappings();
    }
  };

  const rebuildActions = () => {
    actions.clear();
    for (const action of staticActions) {
      actions.set(action.targetId, action);
    }
    for (const source of actionSources) {
      for (const action of source.actions) {
        actions.set(action.targetId, action);
      }
    }
    followKnobs();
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

  const learned = (binding: MidiBinding) => {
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
          mappings = [];
          persisted.activePresetId = null;
          rebuildMappings();
          persist();
          notify();
          return;
        }
        default: {
          break;
        }
      }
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
    subscribe: (listener: () => void): (() => void) => {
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
