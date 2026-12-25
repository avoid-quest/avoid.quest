/**
 * What plays a Node patch, as the rest of Radio sees it. `on-player/node-engine.ts` is it.
 */

import { isEffectContainer } from "@avoid.quest/media/opendaw";
import { Store } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import type { EnginePlan } from "@/lib/node-graph/compile";
import type { createModulationRuntime } from "@/lib/node-graph/modulation-runtime";
import type { ResolvePlatformStream } from "@/lib/platform-stream-refresh";

import type { PlaybackActionErrorReporter } from "../playback-action-errors.js";
import type { EngineParamTarget } from "./param-target.js";

export type StartResult = "playing" | "failed" | "cancelled";

export type DeviceSinkStatus =
  /** No device picked yet: its cables stay silent. */
  | { state: "empty" }
  /** Ready to play, or playing. */
  | { state: "ok" }
  /** The browser can't choose an output: its cables play through Speakers. */
  | { state: "unsupported" }
  /** The device went away: its cables play through Speakers till it's back. */
  | { state: "unplugged" }
  /** setSinkId or play() rejected: its cables play through Speakers. */
  | { state: "failed"; message: string };

/** What a node says when its effects don't run, and why. */
export type BackendBadge = { kind: "bypassed"; why?: string };

/** Badges by node id: each lane's, and each enabled FX node's in it. */
export type NodeBackendBadges = Readonly<Record<string, BackendBadge>>;

export type NodeBackendBadgeStore = Store<NodeBackendBadges>;

export const nodeBackendBadges: NodeBackendBadgeStore =
  new Store<NodeBackendBadges>({});

/** Each Output device node's sink status, by node id, for its body. */
export type NodeSinkStatuses = Readonly<Record<string, DeviceSinkStatus>>;

export type NodeSinkStatusStore = Store<NodeSinkStatuses>;

export const nodeSinkStatuses: NodeSinkStatusStore =
  new Store<NodeSinkStatuses>({});

/** Enabled effect ids in a lane's tree, containers' chains included. */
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
  /** Where lane backend badges are published for the canvas and Rack. */
  backendBadges: NodeBackendBadgeStore;
  /** Where Output device sink statuses are published for their bodies. */
  sinkStatuses: NodeSinkStatusStore;
  /** Node's master volume, applied at every Output node. */
  masterVolume: () => number;
  /** Renews an expired platform stream, or resolves a `yt:` track. */
  resolveStream: ResolvePlatformStream;
  /** Commits `radio` into a lane's source, while it still holds `from`. */
  commitTrack: (laneId: string, from: Radio, radio: Radio) => boolean;
};

export type NodeEngine = {
  readonly plan: EnginePlan;
  /** Where the modulators of a patch run. */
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
  /** Why a parameter can't be moved now, or null while it can. */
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
  monitoringChannels: 0,
  sinks: new Map(),
  soloedOut: { branches: new Set(), sources: new Set() },
  units: new Map(),
};
