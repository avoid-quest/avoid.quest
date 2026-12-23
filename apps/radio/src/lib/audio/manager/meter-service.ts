import {
  ensureOpenDawAudioWorklets,
  retainOpenDawAnimationFrames,
} from "@avoid.quest/media/opendaw";
import type { OpenDawAudioWorkletsFactory } from "@avoid.quest/media/opendaw";
import { createStereoMeter } from "@avoid.quest/media/routing";
import { Effect, Exit, Scope } from "effect";

import type { Unsubscribe } from "../playback/index.js";

type MeterLevel = { left: number; right: number };
type MeterListener = (level: MeterLevel) => void;
type MeterSubscription = { terminate: () => void };
type OpenDawMeterNode = AudioWorkletNode & {
  subscribe: (
    observer: (values: { peak: Float32Array }) => void
  ) => MeterSubscription;
  terminate: () => void;
};
type MeterNodeFactory = (
  context: BaseAudioContext
) => Promise<OpenDawMeterNode>;
type FallbackMeterFactory = (
  source: AudioNode,
  observer: (level: MeterLevel) => void
) => Unsubscribe;
type MeterSlot = {
  fallback: Unsubscribe | null;
  generation: number;
  initialization: Promise<void> | null;
  listeners: Set<MeterListener>;
  node: OpenDawMeterNode | null;
  source: AudioNode | null;
  subscription: MeterSubscription | null;
};

const createMeterSlot = (): MeterSlot => ({
  fallback: null,
  generation: 0,
  initialization: null,
  listeners: new Set(),
  node: null,
  source: null,
  subscription: null,
});

type OpenDawAudioWorkletsLoader = () => Promise<OpenDawAudioWorkletsFactory>;

const loadOpenDawAudioWorklets: OpenDawAudioWorkletsLoader = async () =>
  (await import("@opendaw/studio-core")).AudioWorklets;

/**
 * openDAW's meters read their peaks on its shared AnimationFrame loop, so
 * each meter holds that loop until it is terminated: a runtime cleaning up
 * meanwhile must not freeze it.
 */
const createOpenDawMeterNode = async (
  context: BaseAudioContext,
  loadAudioWorklets: OpenDawAudioWorkletsLoader = loadOpenDawAudioWorklets
): Promise<OpenDawMeterNode> => {
  const releaseFrames = await retainOpenDawAnimationFrames();
  try {
    const worklets = await ensureOpenDawAudioWorklets(
      context,
      await loadAudioWorklets()
    );
    const node: OpenDawMeterNode = worklets.createMeter(2);
    const terminate = node.terminate.bind(node);
    node.terminate = () => {
      releaseFrames();
      terminate();
    };
    return node;
  } catch (error) {
    releaseFrames();
    throw error;
  }
};

const createNativeFallbackMeter: FallbackMeterFactory = (source, observer) => {
  const scope = Scope.makeUnsafe();
  const meter = Effect.runSync(
    createStereoMeter(source.context, source, { mode: "analyser" }).pipe(
      Scope.provide(scope)
    )
  );
  meter.subscribe(({ leftPeak, rightPeak }) =>
    observer({ left: leftPeak, right: rightPeak })
  );
  return () => Effect.runSync(Scope.close(scope, Exit.void));
};

class MeterService {
  private readonly master = createMeterSlot();
  private readonly sounds = new Map<string, MeterSlot>();
  private readonly createMeterNode: MeterNodeFactory;
  private readonly createFallbackMeter: FallbackMeterFactory;

  constructor(
    createMeterNode: MeterNodeFactory = createOpenDawMeterNode,
    createFallbackMeter: FallbackMeterFactory = createNativeFallbackMeter
  ) {
    this.createMeterNode = createMeterNode;
    this.createFallbackMeter = createFallbackMeter;
  }

  getDiagnostics(): {
    activeFallbackMeters: number;
    activeOpenDawMeters: number;
    listenerCount: number;
  } {
    const slots = [this.master, ...this.sounds.values()];
    return {
      activeFallbackMeters: slots.filter(({ fallback }) => fallback !== null)
        .length,
      activeOpenDawMeters: slots.filter(({ node }) => node !== null).length,
      listenerCount: slots.reduce(
        (count, { listeners }) => count + listeners.size,
        0
      ),
    };
  }

  setMasterSource(source: AudioNode | null): Promise<void> {
    return this.setSource(this.master, source, "master");
  }

  subscribeMasterMeter(callback: MeterListener): Unsubscribe {
    return this.subscribe(this.master, callback, "master");
  }

  subscribeMeter(soundId: string, callback: MeterListener): Unsubscribe {
    const slot = this.sounds.get(soundId) ?? createMeterSlot();
    this.sounds.set(soundId, slot);
    return this.subscribe(slot, callback, soundId);
  }

  setSoundSource(soundId: string, source: AudioNode): Promise<void> {
    const slot = this.sounds.get(soundId) ?? createMeterSlot();
    this.sounds.set(soundId, slot);
    return this.setSource(slot, source, soundId);
  }

  clearSoundSource(soundId: string): void {
    const slot = this.sounds.get(soundId);
    if (!slot) {
      return;
    }

    this.deactivate(slot);
    slot.source = null;
    this.notify(slot, { left: 0, right: 0 });
  }

  clear(): void {
    this.deactivate(this.master);
    this.master.source = null;
    this.master.listeners.clear();
    for (const slot of this.sounds.values()) {
      this.deactivate(slot);
      slot.listeners.clear();
    }
    this.sounds.clear();
  }

  private activate(slot: MeterSlot, label: string): Promise<void> {
    if (slot.initialization) {
      return slot.initialization.then(() => this.activate(slot, label));
    }
    if (
      !(slot.source && slot.listeners.size > 0) ||
      slot.node ||
      slot.fallback
    ) {
      return Promise.resolve();
    }

    const { generation, source } = slot;
    const initialization = this.createMeterNode(source.context)
      .then((node) => {
        if (
          slot.generation !== generation ||
          slot.source !== source ||
          slot.listeners.size === 0
        ) {
          node.terminate();
          return;
        }

        slot.node = node;
        try {
          slot.subscription = node.subscribe(({ peak: peaks }) => {
            this.notify(slot, {
              left: peaks[0] ?? 0,
              right: peaks[1] ?? peaks[0] ?? 0,
            });
          });
          source.connect(node);
        } catch (error) {
          // Release the half-wired meter, so its AnimationFrame hold ends
          // before the fallback meter takes over.
          this.releaseNode(slot);
          throw error;
        }
      })
      .catch((error) => {
        console.warn(
          `[MeterService] openDAW meter unavailable for ${label}`,
          error
        );
        if (
          slot.generation === generation &&
          slot.source === source &&
          slot.listeners.size > 0
        ) {
          slot.fallback = this.createFallbackMeter(source, (level) =>
            this.notify(slot, level)
          );
        }
      })
      .finally(() => {
        if (slot.initialization === initialization) {
          slot.initialization = null;
        }
      });
    slot.initialization = initialization;
    return initialization;
  }

  private deactivate(slot: MeterSlot): void {
    slot.generation += 1;
    slot.fallback?.();
    slot.fallback = null;
    this.releaseNode(slot);
  }

  private releaseNode(slot: MeterSlot): void {
    slot.subscription?.terminate();
    slot.subscription = null;
    if (slot.node) {
      try {
        slot.source?.disconnect(slot.node);
      } catch {
        // The graph may already have been disconnected during a source swap.
      }
      slot.node.disconnect();
      slot.node.terminate();
      slot.node = null;
    }
  }

  private notify(slot: MeterSlot, level: MeterLevel): void {
    for (const listener of slot.listeners) {
      listener(level);
    }
  }

  private setSource(
    slot: MeterSlot,
    source: AudioNode | null,
    label: string
  ): Promise<void> {
    this.deactivate(slot);
    slot.source = source;
    return this.activate(slot, label);
  }

  private subscribe(
    slot: MeterSlot,
    callback: MeterListener,
    label: string
  ): Unsubscribe {
    slot.listeners.add(callback);
    this.activate(slot, label);

    return () => {
      slot.listeners.delete(callback);
      if (slot.listeners.size === 0) {
        this.deactivate(slot);
      }
    };
  }
}

export type { FallbackMeterFactory, MeterNodeFactory, OpenDawMeterNode };
export { createOpenDawMeterNode, MeterService };
