import type { EffectsPerformanceSnapshot } from "@avoid.quest/media/opendaw";

import type {
  AudioContextPerformanceSnapshot,
  DeviceSource,
} from "../playback/index.js";

export type AudioPerformanceDiagnostics = {
  context: AudioContextPerformanceSnapshot | null;
  effects: EffectsPerformanceSnapshot | null;
  inputs: {
    diagnostics: NonNullable<ReturnType<DeviceSource["getDiagnostics"]>>;
    soundId: string;
  }[];
  topology: {
    bypassSounds: number;
    compatibilityWorklets: number;
    meterListeners: number;
    meters: number;
    officialSounds: number;
    soundCount: number;
  };
};

type AudioPerformanceInputs = Pick<
  AudioPerformanceDiagnostics,
  "context" | "effects" | "inputs"
> & {
  backends: readonly ("bypass" | "compatibility" | "official" | null)[];
  meter: {
    activeMeters: number;
    listenerCount: number;
  };
  soundCount: number;
};

export function createAudioPerformanceDiagnostics({
  backends,
  context,
  effects,
  inputs,
  meter,
  soundCount,
}: AudioPerformanceInputs): AudioPerformanceDiagnostics {
  return {
    context,
    effects,
    inputs,
    topology: {
      bypassSounds: backends.filter((backend) => backend === "bypass").length,
      compatibilityWorklets: backends.filter(
        (backend) => backend === "compatibility"
      ).length,
      meterListeners: meter.listenerCount,
      meters: meter.activeMeters,
      officialSounds: backends.filter((backend) => backend === "official")
        .length,
      soundCount,
    },
  };
}
