import {
  effect as newEffect,
  isEffectChainActive,
  isEffectContainer,
  MAX_EFFECT_TREE_DEPTH,
  usesDirectEffectLayout,
} from "@avoid.quest/media/opendaw";
import type {
  ContainerType,
  OpenDawEffectOfType,
} from "@avoid.quest/media/opendaw";

import type {
  EffectChainConfig,
  EffectConfig,
} from "@/lib/audio/effects/types";
import type { SplitEffect } from "@/lib/audio/routing/split-stage";
import type { EngineParamTarget } from "@/lib/node-engine/param-target";

import { getNodeDefinition } from "./catalogue";
import { crossfadeOf } from "./crossfade";
import { isEffectNode } from "./schema";
import type { GraphEdge, GraphNode } from "./schema";
import { liveAudioNodes } from "./validate";
import type { IssueCode, WiredEdge } from "./validate";

export const MAX_BANDS = 4;

export const ENCLOSED_KEY_MESSAGE =
  "Connect after the Band Split merges; taps inside its bands are not available yet";

export type NativeFilterPlan = {
  type: "lowpass" | "highpass";
  frequency: number;
  Q: number;
};

export type Trim = {
  gain: number;
  muted: boolean;
  sources?: string[];
  factor?: number;
};

export type TrimPlacement = {
  factor?: number;
  target: EngineParamTarget;
  sources: string[];
  value: number;
};

export const UNITY: Trim = { gain: 1, muted: false };

function addTrim(trim: Trim, edge: Pick<GraphEdge, "gain" | "muted">): Trim {
  return {
    ...trim,
    gain: trim.gain * edge.gain,
    muted: trim.muted || edge.muted,
  };
}

function addFade(trim: Trim, fade: Trim): Trim {
  return {
    ...trim,
    gain: trim.gain * fade.gain,
    sources: [...(trim.sources ?? []), ...(fade.sources ?? [])],
  };
}

function trimLevel(trim: Trim): number {
  return trim.muted ? 0 : trim.gain;
}

export function clampPan(pan: number): number {
  return Math.min(1, Math.max(-1, pan));
}

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

export function effectOf(node: GraphNode | undefined): EffectConfig | null {
  return isEffectNode(node) ? node.data.effect : null;
}

export function defaultChainGain(type: ContainerType): number {
  return newEffect(type, "").chains[0]?.gain ?? 1;
}

function revampFilter(
  node: Extract<GraphNode, { type: "filter" }>,
  order: number
): EffectConfig {
  const pass = node.data.type === "lowpass" ? "lowPass" : "highPass";
  return newEffect("Revamp", node.id, {
    "highPass.enabled": pass === "highPass",
    [`${pass}.enabled`]: true,
    [`${pass}.frequency`]: node.data.frequency,
    [`${pass}.order`]: 0,
    [`${pass}.q`]: 10 ** (node.data.Q / 20),
    order,
  });
}

function lastEnabledIndex(effects: readonly EffectConfig[]): number {
  for (let index = effects.length - 1; index >= 0; index -= 1) {
    if (effects[index]?.enabled) {
      return index;
    }
  }
  return -1;
}

function placeTrim(
  effects: EffectConfig[],
  effect: EffectConfig,
  trim: Trim,
  placements: TrimPlacement[],
  laneId: string
): { effect: EffectConfig; trim: Trim } {
  if (!effect.enabled) {
    return { effect, trim };
  }
  const level = trimLevel(trim);
  const pending = level === 0 ? trim : UNITY;
  const previousIndex = lastEnabledIndex(effects);
  const previous = effects[previousIndex];
  if (previous && !usesDirectEffectLayout(previous)) {
    placements.push({
      factor: level,
      sources: trim.sources ?? [],
      target: {
        effectId: previous.id,
        field: "outputGain",
        kind: "effect",
        laneId,
      },
      value: previous.outputGain * level,
    });
    effects[previousIndex] = {
      ...previous,
      outputGain: previous.outputGain * level,
    };
    return { effect, trim: pending };
  }
  if (trim.sources?.length) {
    placements.push({
      sources: trim.sources,
      target: {
        effectId: effect.id,
        field: "signalGain",
        kind: "effect",
        laneId,
      },
      value: level,
    });
  }
  return {
    effect: {
      ...effect,
      outputGain: level === 0 && effect.dryWet < 1 ? 0 : effect.outputGain,
      signalGain: level,
    },
    trim: pending,
  };
}

// @effect-diagnostics-next-line extendsNativeError:off -- synchronous node-graph compiler error outside Effect
export class LoweringError extends Error {
  readonly nodeId: string;
  readonly code: IssueCode;

  constructor(nodeId: string, code: IssueCode, message: string) {
    super(message);
    this.name = "LoweringError";
    this.nodeId = nodeId;
    this.code = code;
  }
}

export class FreshIds {
  private readonly taken: Set<string>;
  private readonly used = new Set<string>();

  constructor(patchIds: ReadonlySet<string>) {
    this.taken = new Set(patchIds);
  }

  fresh(base: string): string {
    let id = base;
    for (let suffix = 2; this.taken.has(id); suffix += 1) {
      id = `${base}~${suffix}`;
    }
    this.taken.add(id);
    this.used.add(id);
    return id;
  }

  claim(id: string): string {
    if (this.used.has(id)) {
      return this.fresh(id);
    }
    this.used.add(id);
    return id;
  }
}

export type SegmentExit = {
  ids: string[];
  target: string;
  trim: Trim;
  fade?: Trim;
  key?: true;
  pan?: number;
  solo?: boolean;
};

export type OpenSplit = {
  effect: SplitEffect;
  ports: Map<number, { chain: EffectChainConfig; exits: SegmentExit[] }>;
};

export type Segment = {
  nodes: string[];
  effects: EffectConfig[];
  filter: NativeFilterPlan | null;
  pan: number;
  panSource?: string;
  filterSource?: string;
  exits: SegmentExit[];
};

type Walk = {
  current: string;
  effects: EffectConfig[];
  trim: Trim;
};

type SeriesResult = {
  effects: EffectConfig[];
  trim: Trim;
  exits: SegmentExit[];
};

type Branch = { effects: EffectConfig[]; trim: Trim };

const EXIT = "\u0000exit";

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key) ?? [];
  list.push(value);
  map.set(key, list);
}

function range(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index + 1);
}

function portName(handle: string): string {
  return handle.split(":").at(-1) ?? handle;
}

function splitPorts(
  effect: EffectConfig,
  outs: readonly WiredEdge[]
): string[] | null {
  switch (effect.type) {
    case "AudioEffectComposite": {
      return [...new Set(outs.map(({ edge }) => edge.sourceHandle))].toSorted(
        (left, right) =>
          Number(portName(left).slice("branch-".length)) -
          Number(portName(right).slice("branch-".length))
      );
    }
    case "StereoComposite": {
      return ["out:audio:left", "out:audio:right"];
    }
    case "MidSideComposite": {
      return ["out:audio:mid", "out:audio:side"];
    }
    case "FrequencySplit": {
      const crossovers = effect.crossoverFrequencies;
      const bands = crossovers.length + 1;
      const ascending = crossovers.every(
        (frequency, index) =>
          frequency > 0 &&
          (index === 0 || frequency > (crossovers[index - 1] ?? 0))
      );
      if (
        bands < 2 ||
        bands > MAX_BANDS ||
        !ascending ||
        effect.chains.length !== bands
      ) {
        return null;
      }
      return range(bands).map((index) => `out:audio:band-${index}`);
    }
    default: {
      return null;
    }
  }
}

type SplitPort = {
  port: string;
  chain: EffectChainConfig;
  cables: WiredEdge[];
};

function splitPortsOf(
  id: string,
  base: Extract<EffectConfig, { chains: EffectChainConfig[] }>,
  outs: readonly WiredEdge[],
  ids?: FreshIds
): SplitPort[] {
  const ports = splitPorts(base, outs);
  if (!ports) {
    throw new LoweringError(
      id,
      "split-branches",
      `Band Split takes 2 to ${MAX_BANDS} bands`
    );
  }
  const portSet = new Set(ports);
  const cablesByPort = new Map<string, WiredEdge[]>();
  for (const wire of outs) {
    push(cablesByPort, wire.edge.sourceHandle, wire);
  }
  if (outs.some(({ edge }) => !portSet.has(edge.sourceHandle))) {
    throw new LoweringError(
      id,
      "split-branches",
      `Band Split has ${ports.length} bands`
    );
  }
  if (base.chains.some((chain) => chain.effects.length > 0)) {
    throw new LoweringError(
      id,
      "split-branches",
      "FX inside a Split's branches don't play: cable them from its ports"
    );
  }
  const configured = base.chains.toSorted(
    (left, right) => left.order - right.order
  );
  return ports.map((port, index) => {
    const cables = cablesByPort.get(port) ?? [];
    const branchNumber =
      base.type === "AudioEffectComposite"
        ? Number(portName(port).slice("branch-".length))
        : index + 1;
    const own = configured[branchNumber - 1];
    const fallback = `${id}:${portName(port)}`;
    const chain: EffectChainConfig = own
      ? { ...own, id: ids?.claim(own.id) ?? own.id }
      : {
          effects: [],
          gain: defaultChainGain(base.type),
          id: ids?.fresh(fallback) ?? fallback,
          muted: false,
          name: `Branch ${branchNumber}`,
          order: index,
          pan: 0,
          solo: false,
        };
    return { cables, chain, port };
  });
}

export type RegionInput = {
  byId: ReadonlyMap<string, GraphNode>;
  wired: readonly WiredEdge[];
  sinks: ReadonlySet<string>;
};

const plays = (solo: boolean, soloed: readonly boolean[]) =>
  isEffectChainActive({ muted: false, solo }, soloed.includes(true));

class SegmentLowerer {
  readonly nodes: string[] = [];
  pan = 0;
  panSource?: string;
  filterSource?: string;
  filter: NativeFilterPlan | null = null;
  private readonly regions: RegionLowerer;
  private readonly faded = new Set<string>();
  private readonly ids: FreshIds;
  private readonly owner: string;

  constructor(regions: RegionLowerer, ids: FreshIds, owner: string) {
    this.owner = owner;
    this.regions = regions;
    this.ids = ids;
  }

  lowerSeries(
    start: string,
    entry: Trim,
    stop: string | null,
    level = 0
  ): SeriesResult {
    const walk: Walk = {
      current: start,
      effects: [],
      trim: entry,
    };
    let result: SeriesResult | null = null;
    while (result === null) {
      result = this.step(walk, stop, level);
    }
    return result;
  }

  private step(
    walk: Walk,
    stop: string | null,
    level: number
  ): SeriesResult | null {
    const { regions } = this;
    const { current, effects } = walk;
    walk.trim = this.lowerNode(current, walk.trim, effects);
    const outs = regions.outsOf(current);
    const meeting = regions.meetingOf(current);
    if (meeting !== null) {
      const fade = this.faded.has(meeting)
        ? undefined
        : regions.regionFade(current, meeting);
      if (fade) {
        this.faded.add(meeting);
      }
      const placed = placeTrim(
        effects,
        this.lowerRegion(current, meeting, level + 1, effects.length),
        walk.trim,
        regions.trims,
        this.owner
      );
      effects.push(placed.effect);
      walk.trim = placed.trim;
      if (fade) {
        this.faded.delete(meeting);
        walk.trim = addFade(placed.trim, fade);
      }
      if (meeting === stop) {
        return { effects, exits: [], trim: walk.trim };
      }
      if (regions.isCutBefore(meeting)) {
        const ids = regions
          .insOf(meeting)
          .filter(({ edge }) => this.nodes.includes(edge.source))
          .map(({ edge }) => edge.id);
        return {
          effects,
          exits: [{ ids, target: meeting, trim: walk.trim }],
          trim: walk.trim,
        };
      }
      walk.current = meeting;
      return null;
    }
    if (regions.isCutAfter(current) || outs.length !== 1) {
      return {
        effects,
        exits: regions.exitsOf(current, walk.trim),
        trim: walk.trim,
      };
    }
    const next = outs.at(0);
    if (!next) {
      return { effects, exits: [], trim: walk.trim };
    }
    const through = this.through(walk.trim, next.edge);
    const { trim } = through;
    if (next.edge.target === stop) {
      return { effects, exits: [], trim };
    }
    if (regions.isCutBefore(next.edge.target)) {
      return {
        effects,
        exits: [{ ids: [next.edge.id], target: next.edge.target, ...through }],
        trim,
      };
    }
    walk.trim = trim;
    walk.current = next.edge.target;
    return null;
  }

  private through(trim: Trim, edge: GraphEdge) {
    return this.faded.has(edge.target)
      ? { trim: addTrim(trim, edge) }
      : this.regions.through(trim, edge);
  }

  private lowerNode(id: string, trim: Trim, effects: EffectConfig[]): Trim {
    const node = this.regions.node(id);
    this.nodes.push(id);
    let config = effectOf(node);
    switch (node.type) {
      case "gain": {
        return {
          ...trim,
          gain: trim.gain * dbToGain(node.data.gainDb),
          sources: [...(trim.sources ?? []), id],
        };
      }
      case "pan": {
        this.lowerNative(node);
        return trim;
      }
      case "filter": {
        if (this.regions.isLeading(id)) {
          this.lowerNative(node);
          return trim;
        }
        config = revampFilter(node, effects.length);
        break;
      }
      default: {
        break;
      }
    }
    if (!config || isEffectContainer(config)) {
      return trim;
    }
    const { sidechain: _, ...effect } = config;
    const placed = placeTrim(
      effects,
      { ...effect, id, order: effects.length },
      trim,
      this.regions.trims,
      this.owner
    );
    effects.push(placed.effect);
    return placed.trim;
  }

  private lowerNative(
    node: Extract<GraphNode, { type: "filter" | "pan" }>
  ): void {
    if (node.type === "filter") {
      const { Q, frequency, type } = node.data;
      this.filter = { frequency, Q, type };
      this.filterSource = node.id;
    } else {
      this.pan = node.data.pan;
      this.panSource = node.id;
    }
  }

  private lowerBranch(edge: GraphEdge, meeting: string, level: number): Branch {
    const { trim } = this.through(UNITY, edge);
    if (edge.target === meeting) {
      return { effects: [], trim };
    }
    const series = this.lowerSeries(edge.target, UNITY, meeting, level);
    return {
      effects: series.effects,
      trim: {
        gain: trim.gain * series.trim.gain,
        muted: trim.muted || series.trim.muted,
        sources: series.trim.sources,
      },
    };
  }

  private lowerRegion(
    split: string,
    meeting: string,
    level: number,
    order: number
  ): EffectConfig {
    const base = effectOf(this.regions.node(split));
    const outs = this.regions.outsOf(split);
    if (!(base && isEffectContainer(base))) {
      return this.lowerFanOut(`${split}:fan-out`, outs, meeting, level, {
        branchParams: false,
        order,
      });
    }
    this.checkDepth(split, level);
    const ports = splitPortsOf(split, base, outs, this.ids);
    const solos = ports.map(
      ({ cables, chain }) =>
        !(cables.length === 0 && base.type === "AudioEffectComposite") &&
        (chain.solo || cables.some(({ edge }) => edge.solo === true))
    );
    this.leaveOutSoloed(base, ports, solos);
    const chains = ports.flatMap(({ cables, chain }, index) => {
      if (cables.length === 0) {
        return base.type === "AudioEffectComposite"
          ? []
          : [{ ...chain, effects: [], muted: true, order: index }];
      }
      const cable = cables.length === 1 ? cables[0]?.edge : undefined;
      const branch = cable
        ? this.lowerBranch(cable, meeting, level)
        : {
            effects: [
              this.lowerFanOut(
                `${chain.id}:fan-out`,
                cables,
                meeting,
                level + 1,
                {
                  branchParams: true,
                  order: 0,
                }
              ),
            ],
            trim: UNITY,
          };
      if (branch.trim.sources?.length) {
        this.regions.trims.push({
          sources: branch.trim.sources,
          target: {
            chainId: chain.id,
            effectId: split,
            field: "gain",
            kind: "chain",
            laneId: this.owner,
          },
          value: chain.gain * branch.trim.gain,
        });
      }
      return [
        {
          ...chain,
          effects: branch.effects,
          gain: chain.gain * branch.trim.gain,
          muted: chain.muted || branch.trim.muted,
          order: index,
          pan: clampPan(chain.pan + (cable?.pan ?? 0)),
          solo: solos[index] === true,
        },
      ];
    });
    this.regions.meetings.set(split, meeting);
    const { sidechain: _, ...container } = base;
    return {
      ...container,
      chains,
      id: split,
      order,
    };
  }

  private checkDepth(nodeId: string, level: number): void {
    if (level > MAX_EFFECT_TREE_DEPTH) {
      throw new LoweringError(
        nodeId,
        "split-depth",
        `Effects nest at most ${MAX_EFFECT_TREE_DEPTH} deep so the patch can be saved`
      );
    }
  }

  private leaveOutSoloed(
    base: EffectConfig,
    ports: readonly SplitPort[],
    solos: readonly boolean[]
  ): void {
    if (!base.enabled) {
      return;
    }
    for (const [index, { cables }] of ports.entries()) {
      const siblings = cables.map(({ edge }) => edge.solo === true);
      for (const { edge } of cables) {
        if (!(
          plays(solos[index] === true, solos) &&
          (siblings.length < 2 || plays(edge.solo === true, siblings))
        )) {
          this.regions.soloedOut.add(edge.id);
        }
      }
    }
  }

  private lowerFanOut(
    base: string,
    cables: readonly WiredEdge[],
    meeting: string,
    level: number,
    { branchParams, order }: { branchParams: boolean; order: number }
  ): OpenDawEffectOfType<"AudioEffectComposite"> {
    this.checkDepth(cables[0]?.edge.source ?? base, level);
    const id = this.ids.fresh(base);
    return {
      chains: cables.map(({ edge }, index) => {
        const chainId = this.ids.fresh(`${id}:${edge.id}`);
        const branch = this.lowerBranch(edge, meeting, level);
        if (branch.trim.sources?.length) {
          this.regions.trims.push({
            sources: branch.trim.sources,
            target: {
              chainId,
              effectId: id,
              field: "gain",
              kind: "chain",
              laneId: this.owner,
            },
            value: branch.trim.gain,
          });
        }
        return {
          effects: branch.effects,
          gain: branch.trim.gain,
          id: chainId,
          muted: branch.trim.muted,
          name: `Branch ${index + 1}`,
          order: index,
          pan: branchParams ? (edge.pan ?? 0) : 0,
          solo: branchParams && edge.solo === true,
        };
      }),
      dryWet: 1,
      enabled: true,
      id,
      inputGain: 1,
      order,
      outputGain: 1,
      type: "AudioEffectComposite",
    };
  }
}

export class RegionLowerer {
  readonly trims: TrimPlacement[] = [];
  readonly soloedOut = new Set<string>();
  readonly meetings = new Map<string, string>();
  private readonly byId: ReadonlyMap<string, GraphNode>;
  private readonly sinks: ReadonlySet<string>;
  private readonly patchIds: Set<string>;
  private readonly outs = new Map<string, WiredEdge[]>();
  private readonly ins = new Map<string, WiredEdge[]>();
  private readonly keys = new Map<string, WiredEdge[]>();
  private readonly enclosedKeys: string[] = [];
  private readonly postDominators = new Map<string, Set<string>>();
  private readonly regionCache = new Map<string, Set<string>>();
  private readonly leading = new Set<string>();
  private absorbed = new Set<string>();
  private closed = new Map<string, string>();
  private closers = new Set<string>();

  constructor({ byId, wired, sinks }: RegionInput) {
    this.byId = byId;
    this.sinks = sinks;
    this.patchIds = new Set(byId.keys());
    for (const node of byId.values()) {
      const effect = effectOf(node);
      for (const chain of effect && isEffectContainer(effect)
        ? effect.chains
        : []) {
        this.patchIds.add(chain.id);
      }
    }
    const audio = wired.filter(
      ({ edge, from, to }) =>
        from.kind === "audio" &&
        to.kind === "audio" &&
        byId.get(edge.target)?.type !== "follower"
    );
    const keys = wired.filter(
      ({ edge, from, to }) =>
        from.kind === "audio" &&
        (to.kind === "sidechain" || byId.get(edge.target)?.type === "follower")
    );
    const inner = audio.filter(({ edge }) => !sinks.has(edge.target));
    const exits = audio.filter(({ edge }) => sinks.has(edge.target));
    let live = liveAudioNodes(exits, inner);
    for (let size = -1; size !== live.size;) {
      ({ size } = live);
      const heard = live;
      live = liveAudioNodes(
        [
          ...exits,
          ...keys.filter(
            ({ edge }) => sinks.has(edge.target) || heard.has(edge.target)
          ),
        ],
        inner
      );
    }
    const fed = this.fedNodes(audio);
    const kept = (source: string) => fed.has(source) && live.has(source);
    for (const wire of audio) {
      const { source, target } = wire.edge;
      if (kept(source) && (sinks.has(target) || live.has(target))) {
        push(this.outs, source, wire);
        push(this.ins, target, wire);
      }
    }
    this.findLeading();
    this.settleCuts();
    this.placeKeys(
      keys.filter(
        ({ edge }) =>
          kept(edge.source) && (sinks.has(edge.target) || kept(edge.target))
      )
    );
  }

  private placeKeys(keys: readonly WiredEdge[]): void {
    const enclosed = new Set(
      [...this.closed].flatMap(([head, meeting]) => {
        const effect = effectOf(this.byId.get(head));
        return effect?.type === "FrequencySplit"
          ? [head, ...this.regionOf(head, meeting)]
          : [];
      })
    );
    for (const wire of keys) {
      if (enclosed.has(wire.edge.source)) {
        this.enclosedKeys.push(wire.edge.id);
      } else {
        push(this.keys, wire.edge.source, wire);
      }
    }
    if (this.keys.size > 0) {
      this.findLeading();
      this.settleCuts();
    }
  }

  keysInsideRegions(): readonly string[] {
    return this.enclosedKeys;
  }

  private fedNodes(audio: readonly WiredEdge[]): Set<string> {
    const next = new Map<string, string[]>();
    for (const { edge } of audio) {
      push(next, edge.source, edge.target);
    }
    const fed = new Set<string>();
    const queue = [...this.byId.values()]
      .filter((node) => getNodeDefinition(node.type).source)
      .map((node) => node.id);
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (!fed.has(id)) {
        fed.add(id);
        queue.push(...(next.get(id) ?? []));
      }
    }
    return fed;
  }

  outsOf(id: string): WiredEdge[] {
    return this.outs.get(id) ?? [];
  }

  insOf(id: string): WiredEdge[] {
    return this.ins.get(id) ?? [];
  }

  node(id: string): GraphNode {
    const node = this.byId.get(id);
    if (!node) {
      throw new Error(`Node not found: ${id}`);
    }
    return node;
  }

  private fadeOf(edge: GraphEdge): Trim | undefined {
    const fader = crossfadeOf(this.byId.get(edge.target), edge);
    return (
      fader && {
        gain: fader.gain,
        muted: false,
        sources: [`${edge.target}:${fader.side}`],
      }
    );
  }

  regionFade(head: string, meeting: string): Trim | undefined {
    const region = this.regionOf(head, meeting);
    const [first, ...rest] = this.insOf(meeting)
      .map(({ edge }) => edge)
      .filter(({ source }) => source === head || region.has(source));
    return first &&
      rest.every(({ targetHandle }) => targetHandle === first.targetHandle)
      ? this.fadeOf(first)
      : undefined;
  }

  through(trim: Trim, edge: GraphEdge): Pick<SegmentExit, "fade" | "trim"> {
    const next = addTrim(trim, edge);
    const fade = this.fadeOf(edge);
    return fade ? { fade, trim: addFade(next, fade) } : { trim: next };
  }

  private joins(id: string): boolean {
    return this.node(id).type === "crossfade" || this.insOf(id).length > 1;
  }

  private isNative(id: string): boolean {
    const { type } = this.node(id);
    return type === "filter" || type === "pan";
  }

  private findLeading(): void {
    this.leading.clear();
    for (const node of this.byId.values()) {
      if (!getNodeDefinition(node.type).source) {
        continue;
      }
      const seen = new Set<string>();
      let id: string | undefined = node.id;
      while (id !== undefined) {
        const { type } = this.node(id);
        if (this.isNative(id)) {
          if (seen.has(type)) {
            break;
          }
          seen.add(type);
          this.leading.add(id);
        }
        const outs = this.outsOf(id);
        const next = outs[0]?.edge.target;
        id =
          getNodeDefinition(type).effectType ||
          this.keys.has(id) ||
          outs.length !== 1 ||
          next === undefined ||
          this.sinks.has(next) ||
          this.joins(next)
            ? undefined
            : next;
      }
    }
  }

  isModule(id: string): boolean {
    return this.isNative(id) && !this.leading.has(id) && !this.absorbed.has(id);
  }

  private reachesEffect(id: string, upstream: boolean): boolean {
    let current = id;
    for (let steps = 0; steps < this.byId.size; steps += 1) {
      const wires = upstream ? this.insOf(current) : this.outsOf(current);
      const [wire] = wires;
      if (!wire || wires.length > 1) {
        return false;
      }
      const { source, target } = wire.edge;
      if (this.isCutAfter(source) || this.isCutBefore(target)) {
        return false;
      }
      current = upstream ? source : target;
      if (effectOf(this.byId.get(current))) {
        return true;
      }
    }
    return false;
  }

  isCutBefore(id: string): boolean {
    return (
      this.sinks.has(id) ||
      this.isModule(id) ||
      this.isOpenSplit(id) ||
      (this.joins(id) && !this.closers.has(id))
    );
  }

  isOpenSplit(id: string): boolean {
    const effect = effectOf(this.byId.get(id));
    return (
      effect !== null &&
      isEffectContainer(effect) &&
      (this.outs.has(id) || this.keys.has(id)) &&
      !this.closed.has(id)
    );
  }

  openSplit(id: string): OpenSplit {
    const base = effectOf(this.node(id));
    if (!(base && isEffectContainer(base))) {
      throw new LoweringError(
        id,
        "split-branches",
        `Band Split takes 2 to ${MAX_BANDS} bands`
      );
    }
    if (base.type === "FrequencySplit") {
      throw new LoweringError(
        id,
        "split-branches",
        "Band Split branches must meet again"
      );
    }
    const ports = new Map<
      number,
      { chain: EffectChainConfig; exits: SegmentExit[] }
    >();
    for (const [index, { chain, port }] of splitPortsOf(id, base, [
      ...this.outsOf(id),
      ...(this.keys.get(id) ?? []),
    ]).entries()) {
      const exits = this.exitsOf(id, UNITY, port);
      if (exits.length > 0) {
        const position =
          base.type === "AudioEffectComposite"
            ? Number(portName(port).slice("branch-".length)) - 1
            : index;
        ports.set(position, { chain, exits });
      }
    }
    return { effect: base, ports };
  }

  isCutAfter(id: string): boolean {
    return (
      this.isModule(id) ||
      this.keys.has(id) ||
      (this.isRegionHead(id) && !this.closed.has(id))
    );
  }

  exitsOf(id: string, trim: Trim = UNITY, port?: string): SegmentExit[] {
    const from = ({ edge }: WiredEdge) =>
      port === undefined || edge.sourceHandle === port;
    return [
      ...this.outsOf(id)
        .filter(from)
        .map(({ edge }): SegmentExit => ({
          ids: [edge.id],
          target: edge.target,
          ...this.through(trim, edge),
          ...(port === undefined
            ? {}
            : { pan: edge.pan ?? 0, solo: edge.solo === true }),
        })),
      ...(this.keys.get(id) ?? [])
        .filter(from)
        .map(({ edge }): SegmentExit => ({
          ids: [edge.id],
          ...(this.byId.get(edge.target)?.type === "follower"
            ? {}
            : { key: true as const }),
          target: edge.target,
          trim: addTrim(trim, edge),
        })),
    ];
  }

  private isRegionHead(id: string): boolean {
    const effect = effectOf(this.byId.get(id));
    return (
      !this.isModule(id) &&
      ((effect !== null && isEffectContainer(effect)) ||
        this.outsOf(id).length > 1)
    );
  }

  private postDominatorsOf(id: string): Set<string> {
    const known = this.postDominators.get(id);
    if (known) {
      return known;
    }
    const successors = this.sinks.has(id)
      ? [EXIT]
      : this.outsOf(id).map(({ edge }) => edge.target);
    const sets = successors.map((next) =>
      next === EXIT ? new Set([EXIT]) : this.postDominatorsOf(next)
    );
    const [first = new Set<string>(), ...rest] = sets;
    const result = new Set(
      [...first].filter((node) => rest.every((set) => set.has(node)))
    );
    result.add(id);
    this.postDominators.set(id, result);
    return result;
  }

  private meetingPoint(id: string): string | null {
    let nearest: string | null = null;
    let depth = 0;
    for (const candidate of this.postDominatorsOf(id)) {
      if (
        candidate === id ||
        candidate === EXIT ||
        !(
          this.node(candidate).type === "merge" ||
          this.sinks.has(candidate) ||
          this.joins(candidate)
        ) ||
        this.partsAt(id, candidate)
      ) {
        continue;
      }
      const { size } = this.postDominatorsOf(candidate);
      if (size > depth) {
        nearest = candidate;
        depth = size;
      }
    }
    return nearest;
  }

  private partsAt(id: string, meeting: string): boolean {
    const effect = effectOf(this.byId.get(id));
    return (
      this.node(meeting).type === "crossfade" &&
      effect !== null &&
      isEffectContainer(effect) &&
      !this.regionFade(id, meeting)
    );
  }

  private regionOf(head: string, meeting: string): Set<string> {
    const key = `${head}\u0000${meeting}`;
    const known = this.regionCache.get(key);
    if (known) {
      return known;
    }
    const region = new Set<string>();
    const queue = this.outsOf(head).map(({ edge }) => edge.target);
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (id !== meeting && !region.has(id)) {
        region.add(id);
        queue.push(...this.outsOf(id).map(({ edge }) => edge.target));
      }
    }
    this.regionCache.set(key, region);
    return region;
  }

  private settleCuts(): void {
    this.absorbed = new Set(
      [...this.byId.keys()].filter(
        (id) =>
          this.node(id).type === "filter" &&
          !this.leading.has(id) &&
          this.insOf(id).length === 1 &&
          this.outsOf(id).length === 1
      )
    );
    const heads = new Map<string, string>();
    for (const id of this.outs.keys()) {
      const meeting =
        this.isRegionHead(id) && !this.keys.has(id)
          ? this.meetingPoint(id)
          : null;
      if (meeting !== null) {
        heads.set(id, meeting);
      }
    }
    this.closed = new Map(heads);
    for (;;) {
      this.closers = new Set(
        [...this.closed].flatMap(([head, meeting]) => {
          const region = this.regionOf(head, meeting);
          return !this.regionFade(head, meeting) &&
            this.insOf(meeting).every(
              ({ edge }) => edge.source === head || region.has(edge.source)
            )
            ? [meeting]
            : [];
        })
      );
      const next = new Map(
        [...this.closed].filter(([head, meeting]) =>
          [...this.regionOf(head, meeting)].every(
            (id) => !(this.isCutBefore(id) || this.isCutAfter(id))
          )
        )
      );
      const absorbed = new Set(
        [...this.absorbed].filter(
          (id) => this.reachesEffect(id, true) && this.reachesEffect(id, false)
        )
      );
      if (
        next.size === this.closed.size &&
        absorbed.size === this.absorbed.size
      ) {
        return;
      }
      this.closed = next;
      this.absorbed = absorbed;
    }
  }

  lowerSegment(head: string): Segment {
    const segment = new SegmentLowerer(this, new FreshIds(this.patchIds), head);
    const series = segment.lowerSeries(head, UNITY, null);
    return {
      effects: series.effects,
      exits: series.exits,
      filter: segment.filter,
      filterSource: segment.filterSource,
      nodes: segment.nodes,
      pan: segment.pan,
      panSource: segment.panSource,
    };
  }

  meetingOf(id: string): string | null {
    return this.closed.get(id) ?? null;
  }

  isLeading(id: string): boolean {
    return this.leading.has(id);
  }
}
