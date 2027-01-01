import { isEffectContainer } from "@avoid.quest/media/opendaw";
import { Store } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import type { EffectConfig } from "@/lib/audio/effects/types";
import type { EnginePlan } from "@/lib/node-graph/compile";
import type { createModulationRuntime } from "@/lib/node-graph/modulation-runtime";
import type { ResolvePlatformStream } from "@/lib/platform-stream-refresh";

import type { PlaybackActionErrorReporter } from "../playback-action-errors.js";
import type { EngineParamTarget } from "./param-target.js";

export type StartResult = "playing" | "failed" | "cancelled";

export type DeviceSinkStatus =
  | { state: "empty" }
  | { state: "ok" }
  | { state: "unsupported" }
  | { state: "unplugged" }
  | { state: "failed"; message: string };

export type NodeBypasses = Readonly<Record<string, string>>;

export type NodeBypassStore = Store<NodeBypasses>;

export const nodeBypasses: NodeBypassStore = new Store<NodeBypasses>({});

export type NodeSinkStatuses = Readonly<Record<string, DeviceSinkStatus>>;

export type NodeSinkStatusStore = Store<NodeSinkStatuses>;

export const nodeSinkStatuses: NodeSinkStatusStore =
  new Store<NodeSinkStatuses>({});

export function enabledEffectIds(effects: readonly EffectConfig[]): string[] {
  return effects.flatMap((effect) => {
    if (!effect.enabled) {
      return [];
    }
    return isEffectContainer(effect)
      ? [
          effect.id,
          ...effect.chains.flatMap((chain) => enabledEffectIds(chain.effects)),
        ]
      : [effect.id];
  });
}

export type NodeEngineOptions = {
  reportError: PlaybackActionErrorReporter;
  bypasses: NodeBypassStore;
  sinkStatuses: NodeSinkStatusStore;
  masterVolume: () => number;
  resolveStream: ResolvePlatformStream;
  commitTrack: (laneId: string, from: Radio, radio: Radio) => boolean;
};

export type NodeEngine = {
  readonly plan: EnginePlan;
  readonly modulation: Pick<
    Parameters<typeof createModulationRuntime>[0],
    "getContext" | "getNativeHost" | "loadSession"
  >;
  apply: (next: EnginePlan) => void;
  clearTransient: (target?: EngineParamTarget) => void;
  dispose: () => void;
  masterVolumeChanged: () => void;
  onParamsChanged: (listener: () => void) => () => void;
  onTapsChanged: (listener: () => void) => () => void;
  paramSoundId: (target: EngineParamTarget) => string | null;
  paramUnavailable: (target: EngineParamTarget) => string | null;
  pause: (laneId: string) => void;
  pauseAll: () => void;
  play: (laneId: string) => Promise<StartResult>;
  playAll: () => Promise<void>;
  playTrack: (laneId: string, trackIndex: number) => Promise<StartResult>;
  position: (laneId: string) => number | undefined;
  retryOutputDevice: (sinkId: string) => void;
  seek: (laneId: string, position: number) => void;
  setParam: (
    target: EngineParamTarget,
    value: number
  ) => "applied" | "unavailable";
  soundOf: (laneId: string) => string | null;
  tap: (id: string) => AudioNode | null;
};

export const EMPTY_PLAN: EnginePlan = {
  cables: new Map(),
  dry: { cables: new Set(), meetings: new Map() },
  gains: [],
  issues: [],
  lanes: new Map(),
  modulation: { cables: [], program: { followers: [], links: [], nodes: [] } },
  modules: new Map(),
  sinks: new Map(),
  soloedOut: { branches: new Set(), sources: new Set() },
  units: new Map(),
};
