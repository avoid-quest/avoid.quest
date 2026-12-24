import { createStereoMeter } from "@avoid.quest/media/routing";
import type { MeterWorkletFrame } from "@avoid.quest/media/routing";

import { acquireScopedSync } from "../../effect-scope.js";
import type { Unsubscribe } from "../playback/index.js";

/** The highest sample and the loudness, left and right, where 1 is 0 dBFS. */
export type MeterLevel = MeterWorkletFrame;
type MeterListener = (level: MeterLevel) => void;
/** Measures a sound until you call what it gives. */
export type Measure = (
  source: AudioNode,
  listener: MeterListener
) => Unsubscribe;
type MeterSlot = {
  readonly listeners: Set<MeterListener>;
  source: AudioNode | null;
  stop: Unsubscribe | null;
};

const SILENCE: MeterLevel = {
  leftPeak: 0,
  leftRms: 0,
  rightPeak: 0,
  rightRms: 0,
};

const measureWithKit: Measure = (source, listener) => {
  const { release, value: meter } = acquireScopedSync(
    createStereoMeter(source.context, source)
  );
  meter.subscribe(listener);
  return release;
};

const createMeterSlot = (): MeterSlot => ({
  listeners: new Set(),
  source: null,
  stop: null,
});

/** One meter for each sound that somebody watches, and one for all of them together. */
export class MeterService {
  private readonly master = createMeterSlot();
  private readonly sounds = new Map<string, MeterSlot>();
  private readonly measure: Measure;

  constructor(measure: Measure = measureWithKit) {
    this.measure = measure;
  }

  getDiagnostics(): { activeMeters: number; listenerCount: number } {
    const slots = [this.master, ...this.sounds.values()];
    return {
      activeMeters: slots.filter(({ stop }) => stop !== null).length,
      listenerCount: slots.reduce(
        (count, { listeners }) => count + listeners.size,
        0
      ),
    };
  }

  setMasterSource(source: AudioNode | null): void {
    this.setSource(this.master, source);
  }

  subscribeMasterMeter(callback: MeterListener): Unsubscribe {
    return this.subscribe(this.master, callback);
  }

  subscribeMeter(soundId: string, callback: MeterListener): Unsubscribe {
    return this.subscribe(this.soundSlot(soundId), callback);
  }

  setSoundSource(soundId: string, source: AudioNode): void {
    this.setSource(this.soundSlot(soundId), source);
  }

  clearSoundSource(soundId: string): void {
    const slot = this.sounds.get(soundId);
    if (slot) {
      this.setSource(slot, null);
      this.notify(slot, SILENCE);
    }
  }

  clear(): void {
    for (const slot of [this.master, ...this.sounds.values()]) {
      this.setSource(slot, null);
      slot.listeners.clear();
    }
    this.sounds.clear();
  }

  private soundSlot(soundId: string): MeterSlot {
    const slot = this.sounds.get(soundId) ?? createMeterSlot();
    this.sounds.set(soundId, slot);
    return slot;
  }

  private setSource(slot: MeterSlot, source: AudioNode | null): void {
    this.stop(slot);
    slot.source = source;
    this.start(slot);
  }

  private start(slot: MeterSlot): void {
    if (slot.source && !slot.stop && slot.listeners.size > 0) {
      slot.stop = this.measure(slot.source, (level) =>
        this.notify(slot, level)
      );
    }
  }

  private stop(slot: MeterSlot): void {
    slot.stop?.();
    slot.stop = null;
  }

  private notify(slot: MeterSlot, level: MeterLevel): void {
    for (const listener of slot.listeners) {
      listener(level);
    }
  }

  private subscribe(slot: MeterSlot, callback: MeterListener): Unsubscribe {
    slot.listeners.add(callback);
    this.start(slot);
    return () => {
      slot.listeners.delete(callback);
      if (slot.listeners.size === 0) {
        this.stop(slot);
      }
    };
  }
}
