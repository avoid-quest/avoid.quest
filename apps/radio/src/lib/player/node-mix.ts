import {
  effect as makeEffect,
  findEffectInTree,
  isEffectContainer,
} from "@avoid.quest/media/opendaw";
import type {
  Channel,
  Mix,
  NativeEffect,
  Output,
} from "@avoid.quest/media/player";
import type { Queue } from "@avoid.quest/media/queue";
import { Equal } from "effect";

import type { EffectConfig } from "@/lib/audio/effects/types";
import type { EngineParamTarget } from "@/lib/node-engine/param-target";
import type {
  CablePlan,
  Endpoint,
  EnginePlan,
  LanePlan,
  ModulePlan,
  NativeFilterPlan,
  SinkPlan,
} from "@/lib/node-graph/compile";
import { endpointKey } from "@/lib/node-graph/compile";
import type { OutputRoutingSettings } from "@/lib/output-routing.js";

import { DIRECT, speakersOf } from "./mix";
import type { CableEffect, SplitEffectPart } from "./node-effects";
import type { DeckTrack } from "./track";

type NodeChannel = Channel<DeckTrack>;
export type NodeMix = Mix<DeckTrack>;

/** What moves a value for now, and never gets into the patch. */
export interface Overlay {
  readonly target: EngineParamTarget;
  readonly value: number;
}

export interface NodeMixInput {
  readonly plan: EnginePlan;
  readonly masterVolume: number;
  readonly speakers: OutputRoutingSettings;
  /** What each source plays. */
  readonly queues: ReadonlyMap<string, Queue<DeckTrack>>;
  /** Output devices that don't play now. */
  readonly down: ReadonlySet<string>;
  /** Channels whose effects start beside a way that sounds already: without them they would only be louder. */
  readonly held: ReadonlySet<string>;
  readonly overlays: Iterable<Overlay>;
}

/**
 * -120 dB, for a cable that is muted. One at 0 isn't there for the player: what is behind it could
 * move to another engine, and an echo there would lose its tail.
 */
const SILENT = 1e-6;
/** The player's sends stop at +12 dB. What is louder goes through channels that each add as much. */
const LOUDEST_SEND = 4;
/** The channel that openDAW's modulators run on. Nobody hears it. */
export const CLOCK = "clock";
const CLOCK_CHANNEL: NodeChannel = {
  effects: [makeEffect("StereoTool", CLOCK)],
  to: {},
};
const FILTER = "filter";

/** The channel, or the output, of a point of the patch. */
export const channelOf = (point: Endpoint): string => {
  const { id, kind, port } = point;
  if (kind === "lane") {
    return `n:${id}`;
  }
  if (kind === "key") {
    // As the effect that listens to it names it.
    return id;
  }
  return port === undefined ? endpointKey(point) : `port:${port}:${id}`;
};
const spareOf = (sinkId: string, isLive: boolean): string =>
  `${isLive ? "live" : "spare"}:${sinkId}`;

const filterEffect = ({
  frequency,
  Q,
  type,
}: NativeFilterPlan): NativeEffect => ({
  enabled: true,
  frequency,
  id: FILTER,
  q: Q,
  shape: type,
  type: "nativeFilter",
});

const isRealtime = ({ lanes, modules, units }: EnginePlan, from: Endpoint) =>
  from.kind === "lane"
    ? lanes.get(from.id)?.source.kind === "device"
    : (units.get(from.id) ?? modules.get(endpointKey(from)))?.realtime === true;

/**
 * Where a cable ends. A device that doesn't play gives its cables to the main speaker, and what
 * comes from a microphone goes past the delay of that one.
 */
const endOf = (cable: CablePlan, input: NodeMixInput): string => {
  const { from, to } = cable;
  if (to.kind !== "sink") {
    return channelOf(to);
  }
  const isLive = input.speakers.mainDelayMs > 0 && isRealtime(input.plan, from);
  if (input.plan.sinks.get(to.id)?.type === "deviceOut") {
    return input.down.has(to.id) ? spareOf(to.id, isLive) : channelOf(to);
  }
  return isLive ? DIRECT : "main";
};

const balanceEffect = ([left, right]: NonNullable<
  CablePlan["balance"]
>): CableEffect => ({
  enabled: true,
  id: "cable",
  left,
  right,
  type: "nodeCable",
});

/** `effect` with the values that move now. */
const withOverlays = (
  effects: readonly EffectConfig[],
  overlays: readonly Overlay[]
): readonly EffectConfig[] => {
  if (overlays.length === 0) {
    return effects;
  }
  const next = structuredClone([...effects]);
  for (const { target, value } of overlays) {
    const effect =
      "effectId" in target
        ? findEffectInTree(next, target.effectId)
        : undefined;
    const chain =
      target.kind === "chain" && effect && isEffectContainer(effect)
        ? effect.chains.find(({ id }) => id === target.chainId)
        : undefined;
    const owner = target.kind === "chain" ? chain : effect;
    if (owner && "field" in target) {
      Object.assign(owner, { [target.field]: value });
    }
  }
  return next;
};

/** The channels as they were, wherever nothing about them is new: the player skips those. */
const keep = (
  next: Readonly<Record<string, NodeChannel>>,
  before: NodeMix["channels"] | undefined
): Readonly<Record<string, NodeChannel>> =>
  Object.fromEntries(
    Object.entries(next).map(([id, channel]) => {
      const last = before?.[id];
      return [id, last && Equal.equals(last, channel) ? last : channel];
    })
  );

const outputsOf = ({
  masterVolume: volume,
  plan: { sinks },
  speakers,
}: NodeMixInput): Readonly<Record<string, Output>> => {
  const all = [...sinks.values()];
  const isDevice = ({ type }: SinkPlan) => type === "deviceOut";
  const own = { muted: all.find((sink) => !isDevice(sink))?.muted, volume };
  const known = speakersOf(speakers, own);
  return {
    ...known,
    ...Object.fromEntries(
      all
        .filter(isDevice)
        .flatMap<[string, Output]>(({ deviceId = null, id, muted }) => [
          [channelOf({ id, kind: "sink" }), { deviceId, muted, volume }],
          [spareOf(id, false), { ...known.main, muted }],
          [spareOf(id, true), { ...known[DIRECT], muted }],
        ])
    ),
  };
};

const valueOf = (
  moved: readonly Overlay[],
  is: (target: EngineParamTarget) => boolean,
  rest: number
): number => moved.find(({ target }) => is(target))?.value ?? rest;

const filterOf = (filter: NativeFilterPlan, moved: readonly Overlay[]) =>
  filterEffect({
    ...filter,
    frequency: valueOf(
      moved,
      (target) => target.kind === "filter" && target.field === "frequency",
      filter.frequency
    ),
    Q: valueOf(
      moved,
      (target) => target.kind === "filter" && target.field === "Q",
      filter.Q
    ),
  });

const panOf = (pan: number, moved: readonly Overlay[]): number =>
  valueOf(moved, ({ kind }) => kind === "pan", pan);

/** The channels so far, and what goes from where to where, and how loud. */
interface Drawn {
  readonly channels: Record<string, NodeChannel>;
  readonly sends: Map<string, Map<string, number>>;
}

/** All cables between the same two points are one. */
const send = (
  { sends }: Drawn,
  from: string,
  to: string,
  level: number
): void => {
  const all = sends.get(from) ?? new Map<string, number>();
  sends.set(from, all.set(to, (all.get(to) ?? 0) + level));
};

const laneChannel = (
  lane: LanePlan,
  queue: Queue<DeckTrack> | undefined,
  moved: readonly Overlay[]
): NodeChannel => {
  const { cueListen, effects, filter, muted, transport, volume } = lane;
  return {
    cue: cueListen,
    effects: [
      ...(filter ? [filterOf(filter, moved)] : []),
      ...withOverlays(
        effects,
        moved.filter(({ target }) => "effectId" in target)
      ),
    ],
    keyLock: transport?.keyLock,
    loop: transport?.loop,
    muted,
    pan: panOf(lane.pan, moved),
    queue,
    speed: transport?.speed,
    volume,
  };
};

/** A filter, a pan or a sum that several ways share, or a split, which has a channel for each port too. */
const addModule = (
  drawn: Drawn,
  module: ModulePlan,
  moved: readonly Overlay[]
): void => {
  const { channels } = drawn;
  const channelId = channelOf(module);
  if (module.kind === "filter") {
    channels[channelId] = { effects: [filterOf(module.filter, moved)] };
  } else if (module.kind === "pan") {
    channels[channelId] = { pan: panOf(module.pan, moved) };
  } else {
    channels[channelId] = {};
  }
  if (module.kind === "split") {
    const { cabled, effect } = module.split;
    for (const port of cabled) {
      const part: SplitEffectPart = {
        enabled: true,
        id: "part",
        port,
        split: effect,
        type: "nodeSplit",
      };
      const portId = channelOf({ ...module, port });
      channels[portId] = { effects: [part] };
      send(drawn, channelId, portId, 1);
    }
  }
};

const addCable = (
  drawn: Drawn,
  cable: CablePlan,
  to: string,
  overlays: readonly Overlay[]
): void => {
  const level = cable.muted
    ? 0
    : valueOf(
        overlays,
        (target) => target.kind === "send" && target.edgeId === cable.id,
        cable.gain
      );
  let from = channelOf(cable.from);
  if (cable.balance) {
    const helper = `cable:${cable.id}`;
    drawn.channels[helper] = { effects: [balanceEffect(cable.balance)] };
    send(drawn, from, helper, 1);
    from = helper;
  }
  send(drawn, from, to, level);
};

/** Takes what is louder than one send can be through channels that each add as much. */
const addBoosters = (drawn: Drawn, before: NodeMix | undefined): void => {
  const { channels, sends } = drawn;
  for (const [first, all] of [...sends]) {
    for (const [to, level] of [...all]) {
      let from = first;
      let rest = level;
      for (let step = 1; ; step += 1) {
        const helper = `cable:${first}>${to}+${step}`;
        // One that was that loud keeps its channels, or an LFO would change the way all the time.
        if (!(rest > LOUDEST_SEND || before?.channels[helper])) {
          break;
        }
        sends.get(from)?.delete(to);
        channels[helper] = {};
        send(drawn, from, helper, LOUDEST_SEND);
        rest /= LOUDEST_SEND;
        send(drawn, helper, to, rest);
        from = helper;
      }
    }
  }
};

/**
 * A compiled patch as what should sound: each source, shared chain and sum is a channel, and each
 * cable says how much of one goes to another. `before` is the last one.
 */
export function nodeMixOf(input: NodeMixInput, before?: NodeMix): NodeMix {
  const { held, plan, queues } = input;
  const overlays = [...input.overlays];
  const of = (id: string) =>
    overlays.filter(({ target }) => "laneId" in target && target.laneId === id);
  const drawn: Drawn = { channels: {}, sends: new Map() };
  const { channels, sends } = drawn;

  for (const lane of plan.lanes.values()) {
    channels[lane.channelId] = laneChannel(
      lane,
      queues.get(lane.id),
      of(lane.id)
    );
  }
  for (const { effects, id } of plan.units.values()) {
    channels[channelOf({ id, kind: "unit" })] = {
      effects: withOverlays(effects, of(id)),
    };
  }
  for (const module of plan.modules.values()) {
    addModule(drawn, module, of(module.id));
  }
  for (const cable of plan.cables.values()) {
    addCable(drawn, cable, endOf(cable, input), overlays);
  }
  addBoosters(drawn, before);
  for (const [id, channel] of Object.entries(channels)) {
    channels[id] = {
      ...channel,
      to: Object.fromEntries(
        [...(sends.get(id) ?? [])].map(([to, level]) => [
          to,
          Math.max(SILENT, level),
        ])
      ),
      ...(held.has(id) ? { volume: 0 } : {}),
    };
  }
  if (plan.modulation.program.nodes.length > 0) {
    channels[CLOCK] = CLOCK_CHANNEL;
  }
  const outputs = outputsOf(input);
  return {
    channels: keep(channels, before?.channels),
    outputs: Equal.equals(outputs, before?.outputs) ? before?.outputs : outputs,
  };
}

/** The channels with effects that play beside another way from the same place: those would add up until they start. */
export function besideOthers({ cables, units }: EnginePlan): readonly string[] {
  const audio = [...cables.values()].filter(({ kind }) => kind === "audio");
  return [...units.keys()].flatMap((id) => {
    const channelId = channelOf({ id, kind: "unit" });
    const isBeside = audio.some(
      ({ from, to }) =>
        to.kind === "unit" &&
        to.id === id &&
        audio.some(
          (other) =>
            channelOf(other.from) === channelOf(from) &&
            channelOf(other.to) !== channelId
        )
    );
    return isBeside ? [channelId] : [];
  });
}
