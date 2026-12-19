import { createInsertSwitch } from "@avoid.quest/audio/effects";
import type {
  InsertSwitch,
  InsertSwitchTarget,
} from "@avoid.quest/audio/effects";
import { captureError } from "@avoid.quest/error";

import type {
  DesiredEffectsState,
  EffectsRuntimeOutcome,
} from "../../channel-effects.js";
import {
  canUseOfficialOpenDawRuntime,
  hasEnabledEffects,
  isOfficialOpenDawEffect,
  radioOnlyFallback,
  selectOfficialEffects,
} from "../dsp/effects/official-opendaw-mapping.js";
import type { EffectsFallbackCause } from "../dsp/effects/official-opendaw-mapping.js";
import { clampEffectTempo } from "../dsp/effects/tempo.js";
import type { EffectConfig } from "../dsp/effects/types.js";
import {
  audibleSidechainIds,
  effectFieldsAreStructural,
  findEffectInTree,
  updateEffectFieldsInTree,
  withCompatibilityKey,
} from "../dsp/routing/effect-tree.js";
import { getAudioContext, WorkletManager } from "../playback/index.js";
import type { AudioState } from "../playback/index.js";
import {
  convertEffectConfig,
  toPlainEffectConfig,
} from "./audio-manager-effects.js";
import { attachWorkletManagerListeners } from "./audio-manager-graph.js";
import type { SoundInstance } from "./audio-manager-types.js";
import { MonitoringChannelsFullError } from "./effects-graph-runtime.js";
import type {
  EffectsGraphRuntime,
  EffectsPerformanceSnapshot,
  EffectWriteResult,
} from "./effects-graph-runtime.js";
import { OfficialOpenDawRuntime } from "./official-opendaw-runtime.js";

type SidechainConnection = { source: AudioNode; target: AudioNode };
type EffectsInsert = "compatibility" | "official";
type EffectsBackend = InsertSwitchTarget<EffectsInsert>;
type EffectsBackendRouter = InsertSwitch<EffectsInsert>;

type SoundEffectsState = {
  compatibilitySourceCreated: boolean;
  desiredSidechainSoundId: string | null;
  dryWet: number;
  effects: EffectConfig[];
  /** Why it last went to the compatibility engine. */
  fallback: EffectsFallbackCause | null;
  generation: number;
  graph: EffectsBackendRouter | null;
  inputChannels: 1 | 2;
  manager: WorkletManager | null;
  managerPromise: Promise<WorkletManager> | null;
  officialConnected: boolean;
  officialConnectingGeneration: number | null;
  outcome: EffectsRuntimeOutcome;
  /** The backend its router last switched to: what plays. */
  selected: EffectsBackend | null;
  sidechain: SidechainConnection | null;
  tempo: number;
};

type EffectsControllerOptions = {
  workletProcessorUrl: () => string;
  sounds: Map<string, SoundInstance>;
  notifyListeners: (soundId: string, state: AudioState) => void;
  createOfficialRuntime?: (context: AudioContext) => EffectsGraphRuntime;
  createWorkletManager?: (
    context: AudioContext,
    processorUrl: string
  ) => WorkletManager;
};

const createSoundState = (): SoundEffectsState => ({
  compatibilitySourceCreated: false,
  desiredSidechainSoundId: null,
  dryWet: 1,
  effects: [],
  fallback: null,
  generation: 0,
  graph: null,
  inputChannels: 2,
  manager: null,
  managerPromise: null,
  officialConnected: false,
  officialConnectingGeneration: null,
  outcome: { backend: null, ready: false, status: "inactive" },
  selected: null,
  sidechain: null,
  tempo: 120,
});

class EffectsController {
  /** Inserts that are not playback sounds, e.g. Node graph units. */
  private readonly inserts = new Set<string>();
  /** Keys effects can name besides sounds, e.g. a Node key's summed input. */
  private readonly keys = new Map<string, AudioNode>();
  private officialRuntime: EffectsGraphRuntime | null = null;
  private officialRuntimeUnavailable = false as boolean;
  private officialRuntimeWarningReported = false as boolean;
  private readonly officialRegisteredSoundIds = new Set<string>();
  private readonly officialSoundOwners = new Map<string, number>();
  private nextOfficialRuntimeGeneration = 0;
  private nextGeneration = 0;
  private readonly states = new Map<string, SoundEffectsState>();
  private readonly capacityListeners = new Set<() => void>();
  /** A capacity signal is queued: later releases in this task join it. */
  private capacitySignalQueued = false as boolean;
  /** The last selection for an insert openDAW was too full for. */
  private capacityRetry: Promise<unknown> = Promise.resolve();
  private readonly outcomeListeners = new Map<
    string,
    Set<(outcome: EffectsRuntimeOutcome) => void>
  >();
  private readonly workletProcessorUrl: () => string;
  private readonly sounds: Map<string, SoundInstance>;
  private readonly notifyListeners: (
    soundId: string,
    state: AudioState
  ) => void;
  private readonly createOfficialRuntime: (
    context: AudioContext
  ) => EffectsGraphRuntime;
  private readonly createWorkletManager: (
    context: AudioContext,
    processorUrl: string
  ) => WorkletManager;

  constructor({
    workletProcessorUrl,
    sounds,
    notifyListeners,
    createOfficialRuntime = (context) => new OfficialOpenDawRuntime(context),
    createWorkletManager = (context, processorUrl) =>
      new WorkletManager(context, processorUrl),
  }: EffectsControllerOptions) {
    this.workletProcessorUrl = workletProcessorUrl;
    this.sounds = sounds;
    this.notifyListeners = notifyListeners;
    this.createOfficialRuntime = createOfficialRuntime;
    this.createWorkletManager = createWorkletManager;
  }

  /** A playback sound or an insert attached on its own. */
  private hasInsert(id: string): boolean {
    return this.sounds.has(id) || this.inserts.has(id);
  }

  private getState(soundId: string): SoundEffectsState {
    const state = this.states.get(soundId) ?? createSoundState();
    this.states.set(soundId, state);
    return state;
  }

  subscribeRuntimeOutcome(
    soundId: string,
    listener: (outcome: EffectsRuntimeOutcome) => void
  ): () => void {
    const listeners = this.outcomeListeners.get(soundId) ?? new Set();
    this.outcomeListeners.set(soundId, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        this.outcomeListeners.delete(soundId);
      }
    };
  }

  private recordOutcome(
    soundId: string,
    state: SoundEffectsState,
    outcome: EffectsRuntimeOutcome
  ): void {
    state.outcome = outcome;
    for (const listener of this.outcomeListeners.get(soundId) ?? []) {
      try {
        listener(outcome);
      } catch (error) {
        captureError(error, {
          operation: "notifyEffectsRuntimeOutcome",
          surface: "ui",
        });
      }
    }
  }

  private advance(state: SoundEffectsState): number {
    this.nextGeneration += 1;
    state.generation = this.nextGeneration;
    return state.generation;
  }

  private advanceOfficialRuntime(): number {
    this.nextOfficialRuntimeGeneration += 1;
    return this.nextOfficialRuntimeGeneration;
  }

  private claimOfficialSound(soundId: string): number {
    const generation = this.advanceOfficialRuntime();
    this.officialSoundOwners.set(soundId, generation);
    return generation;
  }

  /**
   * Lets go of a registration; a held one frees its channels unless
   * `frees` is false, for one its owner's failed attempt made.
   */
  private deleteOfficialSound(
    soundId: string,
    runtime = this.officialRuntime,
    expectedOwner?: number,
    frees = true
  ): boolean {
    if (
      !runtime ||
      (expectedOwner !== undefined &&
        this.officialSoundOwners.get(soundId) !== expectedOwner)
    ) {
      return false;
    }
    runtime.deleteSound(soundId, this.claimOfficialSound(soundId));
    if (this.officialRegisteredSoundIds.delete(soundId) && frees) {
      this.capacityFreed();
    }
    return true;
  }

  /** Calls `listener` once openDAW channels come free. */
  subscribeCapacityFreed(listener: () => void): () => void {
    this.capacityListeners.add(listener);
    return () => {
      this.capacityListeners.delete(listener);
    };
  }

  /** Channels came free: once whatever let them go is done, say so once. */
  private capacityFreed(): void {
    if (this.capacitySignalQueued) {
      return;
    }
    this.capacitySignalQueued = true;
    queueMicrotask(() => {
      this.capacitySignalQueued = false;
      for (const listener of this.capacityListeners) {
        try {
          listener();
        } catch (error) {
          captureError(error, {
            operation: "notifyEffectsCapacityFreed",
            surface: "ui",
          });
        }
      }
    });
  }

  private shouldProcess(state: SoundEffectsState): boolean {
    return state.dryWet > 0 && hasEnabledEffects(state.effects);
  }

  getRuntimeOutcome(soundId: string): EffectsRuntimeOutcome {
    return (
      this.states.get(soundId)?.outcome ?? {
        backend: null,
        ready: false,
        status: "inactive",
      }
    );
  }

  getPerformanceSnapshot(): EffectsPerformanceSnapshot | null {
    return this.officialRuntime?.getPerformanceSnapshot?.() ?? null;
  }

  async reconcile(
    soundId: string,
    desired: DesiredEffectsState
  ): Promise<EffectsRuntimeOutcome> {
    if (!this.hasInsert(soundId)) {
      return {
        backend: null,
        error: new Error(`Sound with id ${soundId} not found`),
        ready: false,
        status: "failed",
      };
    }
    const state = this.getState(soundId);
    const previousEffects = state.effects;
    const unchanged = this.takeDesired(state, desired);
    const nextEffects = state.effects;

    if (state.compatibilitySourceCreated && !unchanged) {
      this.reconcileCompatibility(soundId, state, previousEffects, nextEffects);
    }
    this.bindCompatibilitySidechain(state);
    this.pruneOfficialSidechainSources();

    if (!state.graph) {
      this.recordOutcome(soundId, state, {
        backend: null,
        ready: false,
        status: "inactive",
      });
      return state.outcome;
    }
    // Unchanged, one openDAW was too full for asks again: channels came free.
    if (
      unchanged &&
      state.outcome.status === "ready" &&
      state.outcome.fallback !== "capacity"
    ) {
      return state.outcome;
    }

    const generation = this.advance(state);
    try {
      await this.select(soundId, state, generation);
      if (state.generation !== generation) {
        return { backend: null, ready: false, status: "superseded" };
      }
      this.recordOutcome(soundId, state, this.readyOutcome(state));
    } catch (error) {
      if (state.generation !== generation) {
        return { backend: null, ready: false, status: "superseded" };
      }
      this.recordOutcome(soundId, state, {
        backend: "bypass",
        error: error instanceof Error ? error : new Error(String(error)),
        ready: true,
        status: "failed",
      });
      this.switchBackend(soundId, state, "bypass", generation);
      captureError(error, {
        operation: "reconcileEffectsRuntime",
        surface: "ui",
      });
    }
    return state.outcome;
  }

  async getModulationHost() {
    if (
      this.officialRuntimeUnavailable ||
      globalThis.crossOriginIsolated !== true
    ) {
      return null;
    }
    this.officialRuntime ??= this.createOfficialRuntime(getAudioContext());
    return (await this.officialRuntime.getModulationHost?.()) ?? null;
  }

  hasEffectModulationField(
    soundId: string,
    target: import("./official-modulation-target").EffectParamTarget
  ): boolean {
    return Boolean(this.officialRuntime?.modulationField?.(soundId, target));
  }

  setEffectFields(
    soundId: string,
    effectId: string,
    config: EffectConfig,
    transient = false
  ): EffectWriteResult {
    const state = this.states.get(soundId);
    const before = state && findEffectInTree(state.effects, effectId);
    if (!(before && this.hasInsert(soundId))) {
      return "unavailable";
    }
    if (transient) {
      return state.officialConnected
        ? (this.officialRuntime?.writeEffect(soundId, effectId, config, true) ??
            "unavailable")
        : "unavailable";
    }
    if (effectFieldsAreStructural(before, config)) {
      return "structural";
    }
    const next = updateEffectFieldsInTree(
      state.effects,
      effectId,
      toPlainEffectConfig(config)
    );
    // A key that starts or stops listening registers or releases its
    // channels, which only a reconcile does.
    if (
      state.outcome.backend === "compatibility" ||
      JSON.stringify(audibleSidechainIds(state.effects)) !==
        JSON.stringify(audibleSidechainIds(next))
    ) {
      return "structural";
    }
    if (
      (state.officialConnectingGeneration !== null &&
        !state.officialConnected) ||
      !state.graph
    ) {
      state.effects = next;
      return "applied";
    }
    if (!state.officialConnected) {
      if (!this.shouldProcess(state)) {
        state.effects = next;
        return "applied";
      }
      return "structural";
    }
    if (!(config.enabled || isOfficialOpenDawEffect(config))) {
      state.effects = next;
      return "applied";
    }
    const result =
      this.officialRuntime?.writeEffect(soundId, effectId, config) ??
      "unavailable";
    if (result === "applied") {
      state.effects = next;
    }
    return result;
  }

  /** Stores what is wanted; returns whether it is what was wanted already. */
  private takeDesired(
    state: SoundEffectsState,
    desired: DesiredEffectsState
  ): boolean {
    const nextEffects = desired.tree.map((effect) =>
      toPlainEffectConfig(effect)
    );
    const nextDryWet = Math.max(0, Math.min(1, desired.dryWet));
    const nextTempo = clampEffectTempo(desired.tempo);
    const unchanged =
      JSON.stringify({
        dryWet: state.dryWet,
        effects: state.effects,
        sidechainSoundId: state.desiredSidechainSoundId,
        tempo: state.tempo,
      }) ===
      JSON.stringify({
        dryWet: nextDryWet,
        effects: nextEffects,
        sidechainSoundId: desired.sidechainSoundId,
        tempo: nextTempo,
      });
    state.effects = nextEffects;
    state.dryWet = nextDryWet;
    state.desiredSidechainSoundId = desired.sidechainSoundId;
    state.tempo = nextTempo;
    return unchanged;
  }

  /**
   * Runs effects between `input` and `output` for an insert that is not a
   * playback sound, e.g. a Node graph unit, through the same backends and
   * fallback as a sound's. It plays silent until a backend is ready.
   */
  async attachInsert(
    id: string,
    input: AudioNode,
    output: AudioNode,
    desired: DesiredEffectsState
  ): Promise<EffectsRuntimeOutcome> {
    this.inserts.add(id);
    // Known before the graph connects, so it mutes the dry path meanwhile.
    this.takeDesired(this.getState(id), desired);
    await this.connectGraph(id, input, output);
    return this.getRuntimeOutcome(id);
  }

  /** Disconnects an insert and drops its effects runtime. */
  detachInsert(id: string): void {
    this.inserts.delete(id);
    this.cleanupSound(id);
  }

  /**
   * Makes `node` a key effects can name in their `sidechain`: openDAW
   * registers it, silent, while an official effect keys from it, and the
   * compatibility engine binds it as a sound's key.
   */
  connectKey(id: string, node: AudioNode): void {
    this.keys.set(id, node);
    this.refreshSidechains();
    const runtime = this.officialRuntime;
    if (runtime && this.officialSidechainTargets().has(id)) {
      // A key that can't get its channels takes its inserts to their
      // fallback, which selects again without it.
      this.registerKey(runtime, id).catch(() => {
        for (const [soundId, state] of this.states) {
          if (
            state.officialConnected &&
            audibleSidechainIds(state.effects).includes(id)
          ) {
            this.refreshRuntimeSelection(soundId);
          }
        }
      });
    }
  }

  releaseKey(id: string): void {
    this.keys.delete(id);
    if (this.officialRegisteredSoundIds.has(id)) {
      this.deleteOfficialSound(id);
    }
    this.refreshSidechains();
  }

  /** Registers a key with openDAW while an official effect still names it. */
  private async registerKey(
    runtime: EffectsGraphRuntime,
    id: string
  ): Promise<void> {
    const node = this.keys.get(id);
    if (!node || this.officialRegisteredSoundIds.has(id)) {
      return;
    }
    const owner = this.claimOfficialSound(id);
    let connected = false;
    try {
      connected = await runtime.connectSidechainSource(id, node, owner, 2);
    } finally {
      if (
        connected &&
        this.keys.get(id) === node &&
        this.officialSoundOwners.get(id) === owner &&
        this.officialSidechainTargets().has(id)
      ) {
        this.officialRegisteredSoundIds.add(id);
      } else {
        // What the runtime made before it failed or went stale goes too.
        this.deleteOfficialSound(id, runtime, owner);
      }
    }
  }

  private readyOutcome(state: SoundEffectsState): EffectsRuntimeOutcome {
    if (!this.shouldProcess(state)) {
      return { backend: "bypass", ready: true, status: "ready" };
    }
    if (state.selected === "official") {
      return { backend: "official", ready: true, status: "ready" };
    }
    if (state.selected === "compatibility" && state.fallback) {
      return {
        backend: "compatibility",
        fallback: state.fallback,
        ready: true,
        status: "ready",
      };
    }
    return {
      backend: null,
      error: new Error("No Effects runtime became ready"),
      ready: false,
      status: "failed",
    };
  }

  private reconcileCompatibility(
    soundId: string,
    state: SoundEffectsState,
    previousTree: readonly EffectConfig[],
    nextTree: readonly EffectConfig[]
  ): void {
    const { manager } = state;
    if (!manager) {
      return;
    }
    const previous = withCompatibilityKey(previousTree);
    const next = withCompatibilityKey(nextTree);
    const previousById = new Map(previous.map((effect) => [effect.id, effect]));
    const nextById = new Map(next.map((effect) => [effect.id, effect]));

    for (const effect of previous) {
      const replacement = nextById.get(effect.id);
      if (!replacement || replacement.type !== effect.type) {
        manager.removeEffect(soundId, effect.id);
      }
    }
    for (const effect of next) {
      const existing = previousById.get(effect.id);
      if (!existing || existing.type !== effect.type) {
        manager.addEffect(
          soundId,
          effect.id,
          effect.type,
          convertEffectConfig(effect),
          effect.order
        );
      } else if (JSON.stringify(existing) !== JSON.stringify(effect)) {
        manager.updateEffect(soundId, effect.id, convertEffectConfig(effect));
      }
    }
    manager.reorderEffects(
      soundId,
      next.map((effect) => effect.id)
    );
    manager.setEffectsDryWet(soundId, state.dryWet);
    manager.setTempo(soundId, state.tempo);
    this.bindCompatibilitySidechain(state);
  }

  private disconnectCompatibilitySidechain(state: SoundEffectsState): void {
    if (!state.sidechain) {
      return;
    }
    try {
      state.sidechain.source.disconnect(state.sidechain.target, 0, 1);
    } catch {
      // The source graph may already have removed the edge.
    }
    state.sidechain = null;
  }

  private bindCompatibilitySidechain(state: SoundEffectsState): boolean {
    this.disconnectCompatibilitySidechain(state);
    if (!(state.desiredSidechainSoundId && state.compatibilitySourceCreated)) {
      return true;
    }
    const source =
      this.keys.get(state.desiredSidechainSoundId) ??
      this.sounds.get(state.desiredSidechainSoundId)?.nodes?.filter;
    const target = state.manager?.node;
    if (!(source && target)) {
      return false;
    }
    source.connect(target, 0, 1);
    state.sidechain = { source, target };
    return true;
  }

  private refreshSidechains(): void {
    for (const state of this.states.values()) {
      this.bindCompatibilitySidechain(state);
    }
  }

  private async getOrCreateWorkletManager(
    soundId: string
  ): Promise<WorkletManager> {
    const state = this.getState(soundId);
    if (state.manager) {
      return state.manager;
    }
    if (state.managerPromise) {
      return state.managerPromise;
    }

    const context =
      (state.graph?.source.context as AudioContext | undefined) ??
      getAudioContext();
    if (!context) {
      throw new Error("Audio context not available");
    }

    const manager = this.createWorkletManager(
      context,
      this.workletProcessorUrl()
    );
    const managerPromise: Promise<WorkletManager> = manager.init().then(() => {
      if (state.managerPromise !== managerPromise) {
        manager.cleanup();
        throw new Error(
          `Effect runtime initialization canceled for ${soundId}`
        );
      }
      state.manager = manager;
      attachWorkletManagerListeners({
        notifyListeners: this.notifyListeners,
        sounds: this.sounds,
        wm: manager,
      });
      // An insert has no sound to show a runtime error: its outcome does.
      if (this.inserts.has(soundId)) {
        manager.on("sourceError", ({ effectId, error }) => {
          this.recordOutcome(soundId, state, {
            backend: "compatibility",
            error: new Error(effectId ? `[${effectId}] ${error}` : error),
            fallback: state.fallback ?? undefined,
            ready: true,
            status: "failed",
          });
        });
      }
      this.refreshSidechains();
      return manager;
    });
    state.managerPromise = managerPromise;

    try {
      return await managerPromise;
    } finally {
      if (state.managerPromise === managerPromise) {
        state.managerPromise = null;
      }
    }
  }

  async connectGraph(
    soundId: string,
    source: AudioNode,
    destination: AudioNode,
    inputChannels: 1 | 2 = 2
  ): Promise<boolean> {
    const state = this.getState(soundId);
    this.disconnectGraph(soundId, state);
    state.inputChannels = inputChannels;

    const shouldProcess = this.shouldProcess(state);
    // Keep effectful sources silent while their requested backend prepares,
    // but make the dry path available synchronously for the mobile play call.
    state.graph = createInsertSwitch(
      source,
      destination,
      ["compatibility", "official"],
      { muted: shouldProcess }
    );
    const generation = this.advance(state);
    // A source can be replaced independently of the compatibility effect that
    // consumes it as a sidechain. Rebind existing intents to the new native
    // graph without forcing this (possibly dry) source through a worklet.
    this.refreshSidechains();
    if (!shouldProcess) {
      // A dry source may already feed an official sidechain. Its media graph
      // can be reconstructed independently, so replace the official
      // non-monitoring registration with this exact AudioNode. This does not
      // create a compatibility runtime for the source.
      this.registerNonOfficialSource(soundId, state, generation).catch(
        (error: unknown) => {
          if (
            this.states.get(soundId) === state &&
            state.generation === generation
          ) {
            captureError(error, {
              operation: "registerEffectsSidechain",
              surface: "ui",
            });
          }
        }
      );
      this.recordOutcome(soundId, state, {
        backend: "bypass",
        ready: true,
        status: "ready",
      });
      return true;
    }

    try {
      await this.select(soundId, state, generation);
    } catch (error) {
      const ownsGraph = state.graph?.source === source;
      if (ownsGraph && state.generation === generation) {
        this.switchBackend(soundId, state, "bypass", generation);
        this.recordOutcome(soundId, state, {
          backend: "bypass",
          error: error instanceof Error ? error : new Error(String(error)),
          ready: true,
          status: "failed",
        });
        captureError(error, {
          operation: "connectEffectsRuntime",
          surface: "ui",
        });
      }
      return ownsGraph;
    }
    // Runtime selection can be superseded by an effect edit while it awaits a
    // worklet. The stable router is still valid and the newer generation owns
    // the eventual backend; returning false here would make AudioManager add a
    // second dry edge alongside this graph.
    const ownsGraph = state.graph?.source === source;
    if (ownsGraph && state.generation === generation) {
      this.recordOutcome(soundId, state, this.readyOutcome(state));
    }
    return ownsGraph;
  }

  private async ensureCompatibilitySource(
    soundId: string,
    state: SoundEffectsState,
    generation: number
  ): Promise<boolean> {
    if (
      state.generation !== generation ||
      this.states.get(soundId) !== state ||
      !state.graph
    ) {
      return false;
    }
    const manager = await this.getOrCreateWorkletManager(soundId);
    if (
      state.generation !== generation ||
      this.states.get(soundId) !== state ||
      !state.graph ||
      !(manager.node && manager.outputNode)
    ) {
      return false;
    }
    if (!state.compatibilitySourceCreated) {
      manager.createStreamSource(soundId);
      state.compatibilitySourceCreated = true;
      this.replayCompatibilityState(soundId, state);
      manager.startSource(soundId);
    }
    this.connectCompatibilityGraph(state);
    this.refreshSidechains();
    return true;
  }

  private replayCompatibilityState(
    soundId: string,
    state: SoundEffectsState
  ): void {
    const { manager } = state;
    if (!manager) {
      return;
    }
    for (const effect of withCompatibilityKey(state.effects).sort(
      (left, right) => left.order - right.order
    )) {
      manager.addEffect(
        soundId,
        effect.id,
        effect.type,
        convertEffectConfig(effect),
        effect.order
      );
    }
    manager.setEffectsDryWet(soundId, state.dryWet);
    manager.setTempo(soundId, state.tempo);
  }

  pauseSource(soundId: string): void {
    const state = this.states.get(soundId);
    if (!state) {
      return;
    }
    state.manager?.pauseSource(soundId);
    const generation = this.advance(state);
    this.switchBackend(soundId, state, "muted", generation);
  }

  resumeSource(soundId: string): void {
    const state = this.states.get(soundId);
    if (!state) {
      return;
    }
    state.manager?.resumeSource(soundId);
    this.refreshRuntimeSelection(soundId);
  }

  stopSource(soundId: string): void {
    const state = this.states.get(soundId);
    if (!state) {
      return;
    }
    state.manager?.stopSource(soundId);
    const generation = this.advance(state);
    this.switchBackend(soundId, state, "muted", generation);
  }

  cleanupSound(soundId: string): void {
    const state = this.states.get(soundId);
    if (!state) {
      return;
    }
    this.advance(state);
    this.disconnectCompatibilitySidechain(state);
    this.disconnectGraph(soundId, state);
    if (state.officialConnectingGeneration !== null) {
      this.deleteOfficialSound(soundId);
      state.officialConnectingGeneration = null;
    }
    state.managerPromise = null;
    state.manager?.cleanup();
    state.manager = null;
    this.states.delete(soundId);

    for (const other of this.states.values()) {
      if (other.desiredSidechainSoundId === soundId) {
        this.bindCompatibilitySidechain(other);
      }
    }
    this.pruneOfficialSidechainSources();
  }

  /**
   * Lets go of an openDAW runtime that failed to start, so the next insert
   * starts a new one; a running one stays.
   */
  discardFailedRuntime(): void {
    if (this.officialRuntime?.startupFailed) {
      this.officialRuntime.cleanup();
      this.officialRuntime = null;
    }
  }

  cleanup(): void {
    for (const [soundId, state] of this.states) {
      this.advance(state);
      this.disconnectCompatibilitySidechain(state);
      this.disconnectGraph(soundId, state);
      if (state.officialConnectingGeneration !== null) {
        this.deleteOfficialSound(soundId);
        state.officialConnectingGeneration = null;
      }
      state.managerPromise = null;
      state.manager?.cleanup();
    }
    this.states.clear();
    this.inserts.clear();
    this.keys.clear();
    this.officialRegisteredSoundIds.clear();
    this.officialSoundOwners.clear();
    this.officialRuntime?.cleanup();
    this.officialRuntime = null;
  }

  /**
   * Every runtime selection starts here. One for an insert openDAW was too
   * full for waits for the last such, so one's partial registration never
   * refuses another's.
   */
  private select(
    soundId: string,
    state: SoundEffectsState,
    generation: number
  ): Promise<void> {
    if (state.outcome.fallback !== "capacity") {
      return this.selectRuntime(soundId, state, generation);
    }
    const selecting = this.capacityRetry.then(() =>
      state.generation === generation
        ? this.selectRuntime(soundId, state, generation)
        : undefined
    );
    this.capacityRetry = selecting.catch(() => undefined);
    return selecting;
  }

  private async selectRuntime(
    soundId: string,
    state: SoundEffectsState,
    generation: number
  ): Promise<void> {
    if (!this.shouldProcess(state)) {
      if (state.officialConnectingGeneration !== null) {
        this.releaseOfficialSound(soundId, state);
      }
      this.switchBackend(soundId, state, "bypass", generation);
      await this.registerNonOfficialSource(soundId, state, generation);
      return;
    }

    const fallback =
      radioOnlyFallback(state.effects) ??
      (await this.connectOfficial(soundId, state, generation));
    if (!fallback) {
      this.switchBackend(soundId, state, "official", generation);
      return;
    }

    if (await this.ensureCompatibilitySource(soundId, state, generation)) {
      state.fallback = fallback;
      this.switchBackend(soundId, state, "compatibility", generation);
      await this.registerNonOfficialSource(soundId, state, generation);
    }
  }

  private isCurrentOfficialAttempt(
    soundId: string,
    state: SoundEffectsState,
    generation: number,
    graph: EffectsBackendRouter,
    runtime: EffectsGraphRuntime,
    runtimeGeneration: number
  ): boolean {
    return (
      state.generation === generation &&
      state.graph === graph &&
      this.officialRuntime === runtime &&
      this.officialSoundOwners.get(soundId) === runtimeGeneration &&
      canUseOfficialOpenDawRuntime(state.effects)
    );
  }

  private releaseOfficialSound(
    soundId: string,
    state: SoundEffectsState,
    runtime = this.officialRuntime,
    runtimeGeneration?: number,
    frees = true
  ): boolean {
    if (
      this.states.get(soundId) !== state ||
      !this.deleteOfficialSound(soundId, runtime, runtimeGeneration, frees)
    ) {
      return false;
    }
    state.officialConnected = false;
    this.pruneOfficialSidechainSources(this.officialSidechainTargets(), frees);
    return true;
  }

  /**
   * What the failed attempt made frees nothing; only channels it held as a
   * key no official effect keys from any more come free.
   */
  private handleOfficialConnectionFailure(
    soundId: string,
    state: SoundEffectsState,
    runtime: EffectsGraphRuntime,
    runtimeGeneration: number,
    wasOfficialConnected: boolean,
    heldAsKey: boolean,
    isStale: boolean,
    error: unknown
  ): void {
    if (
      !wasOfficialConnected &&
      this.releaseOfficialSound(
        soundId,
        state,
        runtime,
        runtimeGeneration,
        false
      ) &&
      heldAsKey &&
      !this.officialSidechainTargets().has(soundId)
    ) {
      this.capacityFreed();
    }
    if (!isStale) {
      this.reportOfficialRuntimeFailure(error);
    }
  }

  /** Connects the insert to openDAW; why it can't, or null once it is. */
  private async connectOfficial(
    soundId: string,
    state: SoundEffectsState,
    generation: number
  ): Promise<EffectsFallbackCause | null> {
    if (this.officialRuntimeUnavailable) {
      return "not-isolated";
    }
    if (globalThis.crossOriginIsolated !== true) {
      this.officialRuntimeUnavailable = true;
      this.reportOfficialRuntimeFailure(
        new Error("Cross-origin isolation is unavailable")
      );
      return "not-isolated";
    }
    const { graph } = state;
    // A stale attempt's cause is never shown: its newer one's is.
    const refused = () => radioOnlyFallback(state.effects) ?? "startup-failed";
    if (!(graph && canUseOfficialOpenDawRuntime(state.effects))) {
      return refused();
    }

    const runtime =
      this.officialRuntime ??
      this.createOfficialRuntime(graph.source.context as AudioContext);
    this.officialRuntime = runtime;
    state.officialConnectingGeneration = generation;
    const wasOfficialConnected = state.officialConnected;
    // Its channels as a key, which a failed attempt lets go of too.
    const heldAsKey = this.officialRegisteredSoundIds.has(soundId);
    const runtimeGeneration = this.claimOfficialSound(soundId);
    try {
      const connectingEffects = state.effects;
      const connected = await runtime.connectSound(
        soundId,
        graph.source,
        graph.gain("official"),
        runtimeGeneration,
        state.inputChannels,
        {
          dryWet: state.dryWet,
          effects: selectOfficialEffects(state.effects),
          tempo: state.tempo,
        }
      );
      if (!(
        connected &&
        this.isCurrentOfficialAttempt(
          soundId,
          state,
          generation,
          graph,
          runtime,
          runtimeGeneration
        )
      )) {
        if (connected && state.officialConnectingGeneration === generation) {
          this.releaseOfficialSound(soundId, state, runtime, runtimeGeneration);
        }
        return refused();
      }

      // Knobs may have changed while the worklet initialized; connect used a snapshot.
      if (state.effects !== connectingEffects) {
        runtime.syncEffects(soundId, selectOfficialEffects(state.effects));
      }
      this.officialRegisteredSoundIds.add(soundId);
      state.officialConnected = true;
      // Its keys take their input channels with it; if one can't, it
      // falls back, as an insert that can't fit does.
      await this.registerNonOfficialSources(runtime, soundId);
      return state.generation === generation &&
        state.graph === graph &&
        state.officialConnected
        ? null
        : refused();
    } catch (error) {
      const isStale =
        state.generation !== generation ||
        state.graph !== graph ||
        this.officialRuntime !== runtime;
      // A rejected connect can leave a partially created unit behind. The
      // owner token prevents stale work from deleting a newer monitoring or
      // non-monitoring registration for the same sound.
      this.handleOfficialConnectionFailure(
        soundId,
        state,
        runtime,
        runtimeGeneration,
        wasOfficialConnected,
        heldAsKey,
        isStale,
        error
      );
      return error instanceof MonitoringChannelsFullError
        ? "capacity"
        : "startup-failed";
    } finally {
      if (state.officialConnectingGeneration === generation) {
        state.officialConnectingGeneration = null;
      }
    }
  }

  private async registerNonOfficialSources(
    runtime: EffectsGraphRuntime,
    exceptSoundId: string
  ): Promise<void> {
    const targets = this.officialSidechainTargets();
    this.pruneOfficialSidechainSources(targets);
    for (const [soundId, state] of this.states) {
      if (
        soundId === exceptSoundId ||
        !targets.has(soundId) ||
        state.officialConnected ||
        state.officialConnectingGeneration === state.generation ||
        !state.graph
      ) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: registrations mutate shared runtime ownership in order
      await this.registerNonOfficialSource(soundId, state, state.generation);
    }
    for (const id of this.keys.keys()) {
      if (targets.has(id)) {
        // biome-ignore lint/performance/noAwaitInLoops: registrations mutate shared runtime ownership in order
        await this.registerKey(runtime, id);
      }
    }
  }

  private async registerNonOfficialSource(
    soundId: string,
    state: SoundEffectsState,
    generation: number
  ): Promise<void> {
    const runtime = this.officialRuntime;
    const { graph } = state;
    const isOfficialSidechain = this.officialSidechainTargets().has(soundId);
    if (
      !(runtime && graph && isOfficialSidechain) ||
      state.officialConnected ||
      state.officialConnectingGeneration === state.generation ||
      this.states.get(soundId) !== state ||
      state.generation !== generation
    ) {
      return;
    }
    const runtimeGeneration = this.claimOfficialSound(soundId);
    const connected = await runtime.connectSidechainSource(
      soundId,
      graph.source,
      runtimeGeneration,
      state.inputChannels
    );
    if (!connected) {
      return;
    }
    const remainsSidechain = this.officialSidechainTargets().has(soundId);
    if (
      this.officialSoundOwners.get(soundId) !== runtimeGeneration ||
      this.states.get(soundId) !== state ||
      state.generation !== generation ||
      state.officialConnected ||
      !remainsSidechain
    ) {
      this.deleteOfficialSound(soundId, runtime, runtimeGeneration);
      return;
    }
    this.officialRegisteredSoundIds.add(soundId);
  }

  /** The sounds and keys official effects key from. */
  private officialSidechainTargets(): Set<string> {
    const targets = new Set<string>();
    for (const state of this.states.values()) {
      if (state.officialConnected) {
        for (const id of audibleSidechainIds(state.effects)) {
          targets.add(id);
        }
      }
    }
    return targets;
  }

  private pruneOfficialSidechainSources(
    targets = this.officialSidechainTargets(),
    frees = true
  ): void {
    const runtime = this.officialRuntime;
    if (!runtime) {
      return;
    }
    for (const [soundId, state] of this.states) {
      if (
        this.officialRegisteredSoundIds.has(soundId) &&
        !state.officialConnected &&
        state.officialConnectingGeneration === null &&
        !targets.has(soundId)
      ) {
        this.deleteOfficialSound(soundId, runtime, undefined, frees);
      }
    }
    for (const id of this.keys.keys()) {
      if (this.officialRegisteredSoundIds.has(id) && !targets.has(id)) {
        this.deleteOfficialSound(id, runtime, undefined, frees);
      }
    }
  }

  private reportOfficialRuntimeFailure(error: unknown): void {
    console.warn(
      "[EffectsController] Official openDAW runtime unavailable for this source; using compatibility effects",
      error
    );
    if (this.officialRuntimeWarningReported) {
      return;
    }
    this.officialRuntimeWarningReported = true;
    import("sonner")
      .then(({ toast }) =>
        toast.warning("Some effects run in basic mode in this browser")
      )
      .catch(() => undefined);
  }

  private connectCompatibilityGraph(state: SoundEffectsState): void {
    const { graph, manager } = state;
    if (!(graph && manager?.node && manager.outputNode)) {
      return;
    }
    graph.connect("compatibility", manager.node, manager.outputNode);
  }

  private disconnectCompatibilityGraph(state: SoundEffectsState): void {
    const { graph, manager } = state;
    if (!(graph && manager?.node && manager.outputNode)) {
      return;
    }
    graph.disconnect("compatibility", manager.node, manager.outputNode);
  }

  private disconnectGraph(soundId: string, state: SoundEffectsState): void {
    const { graph } = state;
    if (!graph) {
      return;
    }
    this.disconnectCompatibilityGraph(state);
    graph.dispose();
    state.graph = null;
    if (this.officialRegisteredSoundIds.has(soundId)) {
      this.releaseOfficialSound(soundId, state);
    }
  }

  private releaseCompatibilityRuntime(state: SoundEffectsState): void {
    this.disconnectCompatibilitySidechain(state);
    this.disconnectCompatibilityGraph(state);
    state.managerPromise = null;
    state.manager?.cleanup();
    state.manager = null;
    state.compatibilitySourceCreated = false;
  }

  private switchBackend(
    soundId: string,
    state: SoundEffectsState,
    backend: EffectsBackend,
    generation: number
  ): void {
    const { graph } = state;
    if (!(graph && state.generation === generation)) {
      return;
    }

    state.selected = backend;
    graph.switchTo(backend, () => {
      if (state.graph !== graph || state.generation !== generation) {
        return;
      }
      if (backend !== "compatibility" && backend !== "muted" && state.manager) {
        this.releaseCompatibilityRuntime(state);
      }
      // Once off openDAW, its official registration becomes a key's; one
      // that is a key's already stays as it is.
      if (backend !== "official" && state.officialConnected) {
        this.releaseOfficialSound(soundId, state);
        this.registerNonOfficialSource(soundId, state, generation).catch(
          (error: unknown) => {
            if (
              this.states.get(soundId) === state &&
              state.generation === generation
            ) {
              captureError(error, {
                operation: "registerEffectsSidechain",
                surface: "ui",
              });
            }
          }
        );
      }
    });
  }

  private refreshRuntimeSelection(soundId: string): void {
    const state = this.states.get(soundId);
    if (!state?.graph) {
      return;
    }
    const generation = this.advance(state);
    this.select(soundId, state, generation)
      .then(() => {
        if (state.generation === generation) {
          this.recordOutcome(soundId, state, this.readyOutcome(state));
        }
      })
      .catch((error: unknown) => {
        if (state.generation === generation) {
          this.switchBackend(soundId, state, "bypass", generation);
          this.recordOutcome(soundId, state, {
            backend: "bypass",
            error: error instanceof Error ? error : new Error(String(error)),
            ready: true,
            status: "failed",
          });
          captureError(error, {
            operation: "selectEffectsRuntime",
            surface: "ui",
          });
        }
      });
  }
}

export { EffectsController };
