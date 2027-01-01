import {
  audibleEffects,
  findEffectInTree,
  isEffectContainer,
} from "@avoid.quest/media/opendaw";
import { Mixing, StereoMatrix } from "@opendaw/lib-dsp";

import type {
  EffectChainConfig,
  EffectConfig,
} from "@/lib/audio/effects/types";
import type { SplitStageConfig } from "@/lib/audio/routing/split-stage";
import type { EngineParamTarget } from "@/lib/node-engine/param-target";

import { getNodeDefinition, isEffectNodeType } from "./catalogue";
import { laneChannelId, laneSoundId } from "./identifiers";
import { modulationProgram } from "./modulation-program";
import {
  clampPan,
  dbToGain,
  effectOf,
  ENCLOSED_KEY_MESSAGE,
  FreshIds,
  LoweringError,
  RegionLowerer,
  UNITY,
} from "./regions";
import type { NativeFilterPlan, Segment, SegmentExit, Trim } from "./regions";
import {
  isMediaSourceType,
  isModulationNode,
  isRadioSourceNode,
  isStripSource,
} from "./schema";
import type {
  GraphEdge,
  GraphNode,
  NodeGraph,
  NodeType,
  RadioSourceNode,
  SourceStrip,
} from "./schema";
import { isLocalFileGone } from "./sources";
import { analyseGraph, parameterCables, parseHandleId } from "./validate";
import type { Issue, ValidateOptions, WiredEdge } from "./validate";

export type { NativeFilterPlan } from "./regions";
export { defaultChainGain, MAX_BANDS } from "./regions";

export type StationRadio = NonNullable<
  Extract<GraphNode, { type: "station" }>["data"]["radio"]
>;

type DeviceInNode = Extract<GraphNode, { type: "deviceIn" }>;

type ChannelSelectionPlan = DeviceInNode["data"]["channelSelection"];

export type LaneSource =
  | { kind: "radio"; radio: StationRadio }
  | {
      kind: "device";
      capture?: "display";
      deviceId: string;
      channelSelection: ChannelSelectionPlan;
      echoCancellation: boolean;
    };

type LaneTransport = {
  speed: number;
  keyLock: boolean;
  loop: boolean;
};

export type LanePlan = {
  id: string;
  channelId: string;
  soundId: string;
  source: LaneSource;
  radio: StationRadio;
  volume: number;
  muted: boolean;
  nodes: string[];
  pan: number;
  filter: NativeFilterPlan | null;
  effects: EffectConfig[];
  transport: LaneTransport | null;
  cueListen: boolean;
};

export type Endpoint = {
  kind: "lane" | "unit" | ModulePlan["kind"] | "sink";
  id: string;
  port?: number;
};

export function endpointKey({ kind, id }: Endpoint): string {
  return `${kind}:${id}`;
}

export type CablePlan = {
  id: string;
  edges: string[];
  from: Endpoint;
  to: Endpoint;
  gain: number;
  balance?: [number, number];
  muted: boolean;
  kind: "audio" | "key";
};

type UnitPlan = {
  id: string;
  nodes: string[];
  effects: EffectConfig[];
  realtime: boolean;
};

export type ModulePlan = { id: string; realtime: boolean } & (
  | { kind: "sum" }
  | { kind: "filter"; filter: NativeFilterPlan }
  | { kind: "pan"; pan: number }
  | { kind: "key" }
  | { kind: "tap" }
  | { kind: "split"; split: SplitStageConfig }
);

export type SinkPlan = {
  id: string;
  type: GraphNode["type"];
  deviceId?: string | null;
  muted?: boolean;
};

export type GainPlacement = {
  factor?: number;
  target: EngineParamTarget;
  sources: string[];
  value: number;
};

export type EnginePlan = {
  modulation: {
    program: ReturnType<typeof modulationProgram>;
    cables: GraphEdge[];
  };
  gains: GainPlacement[];
  lanes: Map<string, LanePlan>;
  units: Map<string, UnitPlan>;
  modules: Map<string, ModulePlan>;
  cables: Map<string, CablePlan>;
  sinks: Map<string, SinkPlan>;
  issues: Issue[];
  soloedOut: { sources: Set<string>; branches: Set<string> };
  dry: { cables: Set<string>; meetings: Map<string, string> };
};

export function isRadioSourceLive(
  node: GraphNode | undefined
): node is RadioSourceNode & {
  data: { radio: StationRadio };
} {
  return (
    isRadioSourceNode(node) &&
    node.data.radio !== null &&
    node.data.radio.enabled !== false &&
    !isLocalFileGone(node.data.radio)
  );
}

export function isDeviceInLive(
  node: GraphNode
): node is DeviceInNode & { data: { deviceId: string } } {
  return node.type === "deviceIn" && node.data.deviceId !== null;
}

export function isSourceLive(node: GraphNode): boolean {
  return isRadioSourceLive(node) || isDeviceInLive(node);
}

export function isSoloActive(nodes: readonly GraphNode[]): boolean {
  return nodes.some(
    (node) => isStripSource(node) && isSourceLive(node) && node.data.strip.solo
  );
}

export function deviceInputRadio(
  nodeId: string,
  data: Pick<
    DeviceInNode["data"],
    "channelSelection" | "deviceLabel" | "capture" | "sourceUrl"
  > & {
    deviceId: string;
  }
): StationRadio {
  return {
    enabled: true,
    id: `device-input:${nodeId}`,
    name: data.deviceLabel || "Audio input",
    platformMetadata: {
      ...(data.capture
        ? { capture: data.capture, sourceUrl: data.sourceUrl }
        : {}),
      channelCount: 2,
      channelSelection: data.channelSelection,
      deviceId: data.deviceId,
      deviceLabel: data.deviceLabel,
      itemType: "track",
      platform: "device-input",
      url: "",
    },
    streamUrl: "",
  };
}

type LiveSource = {
  source: LaneSource;
  radio: StationRadio;
  volume: number;
  muted: boolean;
  strip: SourceStrip;
  transport: LaneTransport | null;
  cueListen: boolean;
};

function laneSourceOf(node: GraphNode): LiveSource | null {
  if (isRadioSourceLive(node)) {
    const { muted, radio, strip, volume } = node.data;
    const media = isMediaSourceType(node.type) && "speed" in strip;
    return {
      cueListen: media && strip.cueListen,
      muted,
      radio,
      source: { kind: "radio", radio },
      strip,
      transport: media
        ? { keyLock: strip.keyLock, loop: strip.loop, speed: strip.speed }
        : null,
      volume,
    };
  }
  if (isDeviceInLive(node)) {
    const {
      channelSelection,
      deviceId,
      echoCancellation,
      muted,
      strip,
      volume,
    } = node.data;
    return {
      cueListen: false,
      muted,
      radio: deviceInputRadio(node.id, node.data),
      source: {
        channelSelection,
        deviceId,
        echoCancellation,
        kind: "device",
        ...(node.data.capture ? { capture: node.data.capture } : {}),
      },
      strip,
      transport: null,
      volume,
    };
  }
  return null;
}

export { laneChannelId, laneSoundId } from "./identifiers";

const COMPILED_NODE_TYPES: ReadonlySet<NodeType> = new Set<NodeType>([
  "station",
  "platform",
  "file",
  "deviceIn",
  "filter",
  "pan",
  "gain",
  "merge",
  "crossfade",
  "speakers",
  "deviceOut",
]);

function isCompiled(type: NodeType): boolean {
  return (
    COMPILED_NODE_TYPES.has(type) ||
    isEffectNodeType(type) ||
    (getNodeDefinition(type).category === "control" &&
      getNodeDefinition(type).ship === "v1")
  );
}

type CompileGraph = Pick<NodeGraph, "nodes" | "edges">;

function keyIdOf(fxId: string): string {
  return `node-key:${fxId}`;
}

function keyEffects(
  effects: readonly EffectConfig[],
  keys: ReadonlyMap<string, string>
): EffectConfig[] {
  const visit = (current: readonly EffectConfig[]): EffectConfig[] =>
    current.map((effect) => {
      const channelId = keys.get(keyIdOf(effect.id));
      let next = effect;
      if (channelId !== undefined) {
        next = { ...effect, sidechain: { channelId } };
      }
      return isEffectContainer(next)
        ? {
            ...next,
            chains: next.chains.map((chain) => ({
              ...chain,
              effects: visit(chain.effects),
            })),
          }
        : next;
    });
  return visit(effects);
}

type Prepared = {
  graph: CompileGraph;
  byId: Map<string, GraphNode>;
  issues: Issue[];
  wired: WiredEdge[];
  regions: RegionLowerer;
};

function withoutExcluded(
  graph: CompileGraph,
  nodes: ReadonlySet<string>,
  edges: ReadonlySet<string>
): CompileGraph {
  return {
    edges: graph.edges.filter(
      (edge) =>
        !(
          edges.has(edge.id) ||
          nodes.has(edge.source) ||
          nodes.has(edge.target)
        )
    ),
    nodes: graph.nodes.filter((node) => !nodes.has(node.id)),
  };
}

function isSink(node: GraphNode): boolean {
  return getNodeDefinition(node.type).category === "output";
}

function refuse(graph: CompileGraph): Issue[] {
  return graph.nodes.flatMap((node): Issue[] =>
    isCompiled(node.type)
      ? []
      : [
          {
            code: "unshipped",
            id: node.id,
            message: `${getNodeDefinition(node.type).name} can't play in a patch yet`,
            target: "node",
          },
        ]
  );
}

function refuseEnclosedKeys(regions: RegionLowerer): Issue[] {
  return regions.keysInsideRegions().map((id): Issue => ({
    code: "key-enclosed",
    id,
    message: ENCLOSED_KEY_MESSAGE,
    target: "edge",
  }));
}

function prepare(graph: CompileGraph, options?: ValidateOptions): Prepared {
  const excludedNodes = new Set<string>();
  const excludedEdges = new Set<string>();
  const issues: Issue[] = [];
  for (;;) {
    const kept = withoutExcluded(graph, excludedNodes, excludedEdges);
    const analysis = analyseGraph(kept, options);
    const byId = new Map(kept.nodes.map((node) => [node.id, node]));
    let blocking = analysis.issues;
    if (blocking.length === 0) {
      blocking = refuse(kept);
    }
    const regions =
      blocking.length === 0
        ? new RegionLowerer({
            byId,
            sinks: new Set(
              kept.nodes
                .filter((node) => isSink(node) || node.type === "follower")
                .map((node) => node.id)
            ),
            wired: analysis.wired,
          })
        : null;
    if (regions) {
      blocking = refuseEnclosedKeys(regions);
    }
    if (regions && blocking.length === 0) {
      return {
        byId,
        graph: kept,
        issues,
        regions,
        wired: analysis.wired,
      };
    }
    for (const issue of blocking) {
      issues.push(issue);
      (issue.target === "node" ? excludedNodes : excludedEdges).add(issue.id);
    }
  }
}

function heardFrom(
  { balance, from, gain, muted }: CablePlan,
  sources: readonly string[] = []
): string {
  return JSON.stringify([
    endpointKey(from),
    from.port,
    gain,
    muted,
    balance,
    sources.toSorted(),
  ]);
}

function byHeard(
  cables: readonly CablePlan[],
  heard: (cable: CablePlan) => string
): CablePlan[] {
  return cables.toSorted((left, right) =>
    heard(left).localeCompare(heard(right))
  );
}

type SplitBranch = { chain: EffectChainConfig; exits: SegmentExit[] };

type BranchEnd = {
  balance?: [number, number];
  dry?: { from: Endpoint; trim: Trim };
};

function balanceOf(pan: number): [number, number] | undefined {
  if (pan === 0) {
    return;
  }
  const [left, right] = StereoMatrix.panningToGains(pan, Mixing.Linear);
  return [left, right];
}

function multiply(left: Trim, right: Trim): Trim {
  return {
    factor: (left.factor ?? left.gain) * (right.factor ?? right.gain),
    gain: left.gain * right.gain,
    muted: left.muted || right.muted,
    sources: [...(left.sources ?? []), ...(right.sources ?? [])],
  };
}

function trimBranchEnd(end: BranchEnd, trim: Trim): BranchEnd {
  return {
    ...end,
    dry: end.dry && {
      from: end.dry.from,
      trim: multiply(end.dry.trim, trim),
    },
  };
}

function plays(trim: Trim): boolean {
  return !trim.muted && (trim.factor ?? trim.gain) !== 0;
}

function dryOf(
  effect: EffectConfig,
  scalar: (key: string, value: number) => Trim
): Trim | null {
  const on = effect.enabled;
  const dry = scalar("dry", 1 - (on ? effect.dryWet : 0));
  return plays(dry)
    ? multiply(dry, scalar("outputGain", on ? effect.outputGain : 1))
    : null;
}

const isBranchSoloed = ({ chain, exits }: SplitBranch) =>
  chain.solo || exits.some((exit) => exit.solo);

class PlanBuilder {
  readonly gains: GainPlacement[] = [];
  readonly lanes = new Map<string, LanePlan>();
  readonly units = new Map<string, UnitPlan>();
  readonly modules = new Map<string, ModulePlan>();
  readonly cables = new Map<string, CablePlan>();
  private readonly endpoints = new Map<string, Endpoint>();
  private readonly prepared: Prepared;
  readonly soloedOut = {
    branches: new Set<string>(),
    sources: new Set<string>(),
  };
  readonly dryCables = new Set<string>();
  private readonly cableIds: FreshIds;

  constructor(prepared: Prepared) {
    this.prepared = prepared;
    this.cableIds = new FreshIds(
      new Set(prepared.graph.edges.map((edge) => edge.id))
    );
  }

  private get regions(): RegionLowerer {
    return this.prepared.regions;
  }

  lower(head: string): Segment | null {
    return this.lowered(() => this.regions.lowerSegment(head));
  }

  private lowered<T>(lowering: () => T): T | null {
    try {
      return lowering();
    } catch (error) {
      if (!(error instanceof LoweringError)) {
        throw error;
      }
      this.prepared.issues.push({
        code: error.code,
        id: error.nodeId,
        message: error.message,
        target: "node",
      });
      return null;
    }
  }

  addLane(node: GraphNode, source: LiveSource, soloMuted: boolean): void {
    const segment = this.lower(node.id);
    this.gains.push({
      sources: [
        `${node.id}:strip.pan`,
        ...(segment?.panSource ? [segment.panSource] : []),
      ],
      target: { kind: "pan", laneId: node.id },
      value: (segment?.pan ?? 0) + source.strip.pan,
    });
    if (segment?.filter && segment.filterSource) {
      for (const field of ["frequency", "Q"] as const) {
        this.gains.push({
          sources: [segment.filterSource],
          target: { field, kind: "filter", laneId: node.id },
          value: segment.filter[field],
        });
      }
    }
    const effects = segment?.effects ?? [];
    this.lanes.set(node.id, {
      channelId: laneChannelId(node.id),
      cueListen: source.cueListen,
      effects,
      filter: segment?.filter ?? null,
      id: node.id,
      muted: source.muted,
      nodes: segment?.nodes ?? [node.id],
      pan: clampPan((segment?.pan ?? 0) + source.strip.pan),
      radio: source.radio,
      soundId: laneSoundId(node.id),
      source: source.source,
      transport: source.transport,
      volume: source.volume,
    });
    if (soloMuted) {
      this.soloedOut.sources.add(node.id);
    }
    this.emit(
      segment?.exits ?? [],
      { id: node.id, kind: "lane" },
      {
        gain: dbToGain(source.strip.trimDb),
        muted: false,
        sources: [`${node.id}:strip.trimDb`],
      }
    );
  }

  private emit(
    exits: readonly SegmentExit[],
    from: Endpoint,
    carry: Trim,
    end?: BranchEnd
  ): void {
    for (const exit of exits) {
      const trim = multiply(carry, exit.trim);
      const next = end && trimBranchEnd(end, exit.trim);
      if (exit.key) {
        const key: Endpoint = { id: keyIdOf(exit.target), kind: "key" };
        this.land(exit.ids, from, key, trim, next, "key");
        continue;
      }
      const reached = this.reach(exit.target);
      if (reached?.to) {
        this.land(exit.ids, from, reached.to, trim, next);
      }
      if (reached?.segment && reached.to) {
        this.emit(reached.segment.exits, reached.to, UNITY);
      } else if (reached?.segment) {
        this.emit(reached.segment.exits, from, trim, next);
      }
    }
  }

  private reach(
    target: string
  ): { to: Endpoint | null; segment: Segment | null } | null {
    if (this.regions.isCutBefore(target)) {
      return { segment: null, to: this.endpointOf(target) };
    }
    const segment = this.lower(target);
    if (!segment) {
      return null;
    }
    return {
      segment,
      to: segment.effects.length > 0 ? this.addUnit(target, segment) : null,
    };
  }

  private land(
    ids: readonly string[],
    from: Endpoint,
    to: Endpoint,
    trim: Trim,
    end?: BranchEnd,
    kind: CablePlan["kind"] = "audio"
  ): void {
    this.connect(ids, from, to, trim, kind, end?.balance);
    if (end?.dry) {
      this.connect([], end.dry.from, to, end.dry.trim, kind);
    }
  }

  private connect(
    ids: readonly string[],
    from: Endpoint,
    to: Endpoint,
    { gain, muted, sources, factor }: Trim,
    kind: CablePlan["kind"] = "audio",
    balance?: [number, number]
  ): void {
    const id =
      ids.length === 1 && ids[0] !== undefined
        ? this.cableIds.claim(ids[0])
        : this.cableIds.fresh(ids.join("+") || `${from.id}:dry`);
    const soloed =
      kind === "audio" &&
      from.kind === "lane" &&
      this.soloedOut.sources.has(from.id);
    if (sources?.length) {
      this.gains.push({
        factor,
        sources,
        target: { edgeId: id, kind: "send" },
        value: gain,
      });
    }
    this.cables.set(id, {
      edges: [...ids],
      from,
      gain,
      id,
      kind,
      muted: muted === true || soloed,
      to,
      ...(balance ? { balance } : {}),
    });
  }

  private addModule(module: ModulePlan): void {
    if (module.kind === "pan") {
      this.gains.push({
        sources: [module.id],
        target: { kind: "pan", laneId: module.id },
        value: module.pan,
      });
    }
    if (module.kind === "filter") {
      for (const field of ["frequency", "Q"] as const) {
        this.gains.push({
          sources: [module.id],
          target: { field, kind: "filter", laneId: module.id },
          value: module.filter[field],
        });
      }
    }
    this.modules.set(endpointKey(module), module);
  }

  private addSplit(id: string): Endpoint | null {
    const split = this.lowered(() => this.regions.openSplit(id));
    if (!split) {
      return null;
    }
    const { effect, ports } = split;
    const endpoint: Endpoint = { id, kind: "split" };
    this.endpoints.set(id, endpoint);
    this.addModule({
      id,
      kind: "split",
      realtime: false,
      split: { cabled: [...ports.keys()], effect },
    });
    const on = effect.enabled;
    const mix = on ? effect.dryWet : 0;
    const scalar = this.splitScalar(id, effect);
    const output = scalar("outputGain", on ? effect.outputGain : 1);
    const splitDry = dryOf(effect, scalar);
    const carries = ({ exits }: SplitBranch) =>
      exits.some(
        (exit) =>
          !exit.key && this.regions.node(exit.target).type !== "follower"
      );
    const audible = [...ports.values()].filter(carries).length;
    const share = effect.type === "AudioEffectComposite" ? 1 / audible : 1;
    const anySolo = [...ports.values()].some(isBranchSoloed);
    for (const [position, port] of ports) {
      const from: Endpoint = { ...endpoint, port: position };
      const { chain } = port;
      const open = !chain.muted && (!anySolo || isBranchSoloed(port));
      const dry =
        splitDry && carries(port)
          ? {
              from,
              trim: multiply(splitDry, { gain: share, muted: false }),
            }
          : undefined;
      this.leaveOutSoloed(port, anySolo && !isBranchSoloed(port));
      if (dry && plays(dry.trim)) {
        this.rideDry(port);
      }
      this.emitBranch(from, port, {
        cell: multiply(scalar("dryWet", mix), {
          ...output,
          factor: (output.factor ?? output.gain) * chain.gain,
          gain: output.gain * chain.gain,
          muted: !open,
        }),
        dry,
        input: scalar("inputGain", on ? effect.inputGain : 1),
        pan: chain.pan,
      });
    }
    return endpoint;
  }

  private rideDry({ exits }: SplitBranch): void {
    const cableSolo = exits.some((exit) => exit.solo);
    for (const exit of exits) {
      const silentTap =
        this.regions.node(exit.target).type === "follower" &&
        (!plays(exit.trim) || (cableSolo && !exit.solo));
      if (!(exit.key || silentTap)) {
        for (const id of exit.ids) {
          this.dryCables.add(id);
        }
      }
    }
  }

  private controlled(id: string): Set<string> {
    return new Set(
      parameterCables(this.prepared.graph, this.prepared)
        .filter((cable) => {
          const source = this.prepared.byId.get(cable.source);
          return (
            cable.target === id &&
            !cable.muted &&
            cable.depth !== 0 &&
            isModulationNode(source) &&
            source.data.enabled
          );
        })
        .map((cable) => cable.parameter ?? "dryWet")
    );
  }

  private splitScalar(
    id: string,
    effect: EffectConfig
  ): (key: string, value: number) => Trim {
    const on = effect.enabled;
    const controlled = this.controlled(id);
    return (key, value) => ({
      factor:
        value || (on && controlled.has(key === "dry" ? "dryWet" : key) ? 1 : 0),
      gain: value,
      muted: false,
      sources: on ? [`${id}:${key}`] : [],
    });
  }

  dryMeetings(): Map<string, string> {
    return new Map(
      [...this.regions.meetings].filter(([split]) => {
        const effect = effectOf(this.regions.node(split));
        const dry = effect && dryOf(effect, this.splitScalar(split, effect));
        return dry !== null && plays(dry);
      })
    );
  }

  private leaveOutSoloed({ exits }: SplitBranch, portOut: boolean): void {
    const cableSolo = exits.some((exit) => exit.solo);
    for (const exit of exits) {
      if (!exit.key && (portOut || (cableSolo && !exit.solo))) {
        for (const id of exit.ids) {
          this.soloedOut.branches.add(id);
        }
      }
    }
  }

  private emitBranch(
    from: Endpoint,
    { exits }: SplitBranch,
    {
      cell,
      dry,
      input,
      pan,
    }: Pick<BranchEnd, "dry"> & { cell: Trim; input: Trim; pan: number }
  ): void {
    const cableSolo = exits.some((exit) => exit.solo);
    for (const exit of exits) {
      const before: Trim = {
        ...multiply(exit.trim, input),
        muted: exit.trim.muted || (!exit.key && cableSolo && !exit.solo),
      };
      const wet = multiply(before, cell);
      const tail = { balance: balanceOf(clampPan(pan + (exit.pan ?? 0))), dry };
      if (exit.key) {
        const key: Endpoint = { id: keyIdOf(exit.target), kind: "key" };
        this.connect(exit.ids, from, key, wet, "key", tail.balance);
        if (dry) {
          this.connect([], dry.from, key, multiply(dry.trim, exit.trim), "key");
        }
        continue;
      }
      const { segment = null, to = null } = this.reach(exit.target) ?? {};
      if (segment && to) {
        this.connect(exit.ids, from, to, before);
        this.emit(segment.exits, to, cell, tail);
      } else if (to) {
        const own =
          to.kind === "tap" ? { ...exit.trim, muted: before.muted } : exit.fade;
        const end = own ? trimBranchEnd(tail, own) : tail;
        this.land(exit.ids, from, to, wet, end);
      } else if (segment) {
        this.emit(segment.exits, from, wet, tail);
      }
    }
  }

  private addUnit(id: string, segment: Segment): Endpoint {
    const { effects } = segment;
    this.units.set(id, {
      effects,
      id,
      nodes: segment.nodes,
      realtime: false,
    });
    return { id, kind: "unit" };
  }

  private endpointOf(id: string): Endpoint | null {
    const known = this.endpoints.get(id);
    if (known) {
      return known;
    }
    const node = this.regions.node(id);
    if (this.regions.isOpenSplit(id)) {
      return this.addSplit(id);
    }
    if (node.type === "follower") {
      const tap: Endpoint = { id, kind: "tap" };
      this.endpoints.set(id, tap);
      this.addModule({ id, kind: "tap", realtime: false });
      return tap;
    }
    if (isSink(node)) {
      const sink: Endpoint = { id, kind: "sink" };
      this.endpoints.set(id, sink);
      return sink;
    }
    if (node.type === "filter" || node.type === "pan") {
      const module: Endpoint = { id, kind: node.type };
      this.endpoints.set(id, module);
      this.addModule(
        node.type === "filter"
          ? {
              filter: {
                frequency: node.data.frequency,
                Q: node.data.Q,
                type: node.data.type,
              },
              id,
              kind: "filter",
              realtime: false,
            }
          : { id, kind: "pan", pan: node.data.pan, realtime: false }
      );
      this.emit(this.regions.exitsOf(id), module, UNITY);
      return module;
    }
    const segment = this.lower(id);
    const sum: Endpoint =
      segment && segment.effects.length > 0
        ? this.addUnit(id, segment)
        : { id, kind: "sum" };
    this.endpoints.set(id, sum);
    if (sum.kind === "sum") {
      this.addModule({ id, kind: "sum", realtime: false });
    }
    this.emit(segment?.exits ?? [], sum, UNITY);
    return sum;
  }

  keepWrappers(): void {
    for (const cable of parameterCables(this.prepared.graph, this.prepared)) {
      const source = this.prepared.byId.get(cable.source);
      if (
        !(source && "enabled" in source.data && source.data.enabled) ||
        cable.muted ||
        cable.depth === 0
      ) {
        continue;
      }
      if (
        !["dryWet", "inputGain", "outputGain"].includes(
          cable.parameter ?? "dryWet"
        )
      ) {
        continue;
      }
      for (const owner of [...this.lanes.values(), ...this.units.values()]) {
        const effect = findEffectInTree(owner.effects, cable.target);
        if (effect?.type === "Autotune") {
          effect.keepWrapper = true;
        }
      }
    }
  }

  bindKeys(): void {
    const into = new Map<string, CablePlan[]>();
    for (const cable of this.cables.values()) {
      if (cable.kind === "key") {
        into.set(cable.to.id, [...(into.get(cable.to.id) ?? []), cable]);
      }
    }
    const provenance = new Map(
      this.gains.flatMap((entry) =>
        entry.target.kind === "send"
          ? [[entry.target.edgeId, entry] as const]
          : []
      )
    );
    const hear = (cable: CablePlan) =>
      heardFrom(cable, provenance.get(cable.id)?.sources);
    // oxlint-disable-next-line no-use-before-define -- the two know each other: the order is read from this builder
    const order = new SignalOrder(this);
    const shared = new Map<string, CablePlan[][]>();
    const keyOf = new Map<string, string>();
    for (const [keyId, cables] of into) {
      const audible = cables.some(
        (cable) =>
          !cable.muted &&
          (cable.gain > 0 || (provenance.get(cable.id)?.factor ?? 0) > 0)
      );
      const mine = byHeard(cables, hear);
      const heard = mine.map(hear).join(",");
      const groups = shared.get(heard) ?? [];
      const kept = groups.find((group) =>
        order.canJoin(keyId, group[0]?.to.id ?? keyId)
      );
      const owner = audible ? (kept?.[0]?.to.id ?? keyId) : null;
      if (owner === keyId) {
        shared.set(heard, [...groups, mine]);
        this.addModule({ id: keyId, kind: "key", realtime: false });
      } else {
        this.mergeKey(mine, owner ? (kept ?? []) : []);
      }
      if (owner !== null) {
        order.join(keyId, owner);
        keyOf.set(keyId, owner);
      }
    }
    for (const chain of [...this.lanes.values(), ...this.units.values()]) {
      chain.effects = keyEffects(chain.effects, keyOf);
    }
  }

  private mergeKey(cables: readonly CablePlan[], into: readonly CablePlan[]) {
    for (const cable of cables) {
      this.cables.delete(cable.id);
    }
    for (const [index, cable] of into.entries()) {
      cable.edges.push(...(cables[index]?.edges ?? []));
    }
  }

  markRealtime(): void {
    const into = new Map<string, Endpoint[]>();
    for (const cable of this.cables.values()) {
      const key = endpointKey(cable.to);
      into.set(key, [...(into.get(key) ?? []), cable.from]);
    }
    const known = new Map<string, boolean>();
    const realtime = (endpoint: Endpoint): boolean => {
      const key = endpointKey(endpoint);
      const cached = known.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const result =
        endpoint.kind === "lane"
          ? this.lanes.get(endpoint.id)?.source.kind === "device"
          : (into.get(key) ?? []).every(realtime) && into.has(key);
      known.set(key, result);
      return result;
    };
    for (const unit of this.units.values()) {
      unit.realtime = realtime({ id: unit.id, kind: "unit" });
    }
    for (const module of this.modules.values()) {
      module.realtime = realtime(module);
    }
  }
}

class SignalOrder {
  private readonly cables: ReadonlyMap<string, CablePlan>;
  private readonly parent = new Map<string, string>();

  constructor({
    cables,
    lanes,
    units,
  }: Pick<PlanBuilder, "cables" | "lanes" | "units">) {
    this.cables = cables;
    for (const [kind, chains] of [
      ["lane", lanes],
      ["unit", units],
    ] as const) {
      for (const chain of chains.values()) {
        for (const node of chain.nodes) {
          this.union(
            endpointKey({ id: keyIdOf(node), kind: "key" }),
            endpointKey({ id: chain.id, kind })
          );
        }
      }
    }
  }

  canJoin(keyId: string, other: string): boolean {
    const mine = this.find(endpointKey({ id: keyId, kind: "key" }));
    const theirs = this.find(endpointKey({ id: other, kind: "key" }));
    return (
      mine === theirs ||
      !(this.reaches(mine, theirs) || this.reaches(theirs, mine))
    );
  }

  join(keyId: string, other: string): void {
    this.union(
      endpointKey({ id: keyId, kind: "key" }),
      endpointKey({ id: other, kind: "key" })
    );
  }

  private find(key: string): string {
    const parent = this.parent.get(key);
    if (parent === undefined || parent === key) {
      return key;
    }
    const root = this.find(parent);
    this.parent.set(key, root);
    return root;
  }

  private union(left: string, right: string): void {
    this.parent.set(this.find(left), this.find(right));
  }

  private reaches(from: string, to: string): boolean {
    const next = new Map<string, string[]>();
    for (const cable of this.cables.values()) {
      const source = this.find(endpointKey(cable.from));
      next.set(source, [
        ...(next.get(source) ?? []),
        this.find(endpointKey(cable.to)),
      ]);
    }
    const seen = new Set<string>();
    const queue = [...(next.get(from) ?? [])];
    for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
      if (key === to) {
        return true;
      }
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(...(next.get(key) ?? []));
      }
    }
    return false;
  }
}

function finalizeGains(
  placements: GainPlacement[],
  builder: PlanBuilder
): GainPlacement[] {
  const gains = new Map<string, GainPlacement>();
  for (const placement of placements) {
    if (
      placement.target.kind === "send" &&
      !builder.cables.has(placement.target.edgeId)
    ) {
      continue;
    }
    const key = JSON.stringify(placement.target);
    const previous = gains.get(key);
    gains.set(
      key,
      previous
        ? {
            ...placement,
            factor: (previous.factor ?? 1) * (placement.factor ?? 1),
            sources: [...new Set([...previous.sources, ...placement.sources])],
          }
        : placement
    );
  }
  for (const placement of gains.values()) {
    const { target } = placement;
    if (target.kind === "effect") {
      const owner =
        builder.lanes.get(target.laneId) ?? builder.units.get(target.laneId);
      const effect = owner && findEffectInTree(owner.effects, target.effectId);
      const value: unknown = effect && Reflect.get(effect, target.field);
      if (typeof value === "number") {
        placement.value = value;
      }
    }
  }
  return [...gains.values()];
}

export function compile(
  graph: CompileGraph,
  options?: ValidateOptions
): EnginePlan {
  const prepared = prepare(graph, options);
  const sinks = new Map<string, SinkPlan>();
  for (const node of prepared.graph.nodes) {
    if (node.type === "deviceOut") {
      const { deviceId, muted } = node.data;
      sinks.set(node.id, { deviceId, id: node.id, muted, type: node.type });
    } else if (isSink(node)) {
      sinks.set(node.id, { id: node.id, type: node.type });
    }
  }
  const builder = new PlanBuilder(prepared);
  const anySolo = isSoloActive(prepared.graph.nodes);
  for (const node of prepared.graph.nodes) {
    const source = laneSourceOf(node);
    if (source) {
      builder.addLane(node, source, anySolo && !source.strip.solo);
    }
  }
  builder.keepWrappers();
  builder.bindKeys();
  builder.markRealtime();

  return {
    cables: builder.cables,
    dry: { cables: builder.dryCables, meetings: builder.dryMeetings() },
    gains: finalizeGains(
      [...builder.gains, ...prepared.regions.trims],
      builder
    ),
    issues: prepared.issues,
    lanes: builder.lanes,
    modulation: {
      cables: parameterCables(prepared.graph, prepared),
      program: modulationProgram(prepared.graph, prepared),
    },
    modules: builder.modules,
    sinks,
    soloedOut: {
      branches: new Set([
        ...builder.soloedOut.branches,
        ...prepared.regions.soloedOut,
      ]),
      sources: builder.soloedOut.sources,
    },
    units: builder.units,
  };
}

export function laneRoutes(plan: EnginePlan): Map<string, Set<string>> {
  const out = new Map<string, Endpoint[]>();
  for (const cable of plan.cables.values()) {
    const key = endpointKey(cable.from);
    out.set(key, [...(out.get(key) ?? []), cable.to]);
  }
  const routes = new Map<string, Set<string>>();
  for (const laneId of plan.lanes.keys()) {
    const reached = new Set<string>();
    const seen = new Set<string>();
    const queue: Endpoint[] = [{ id: laneId, kind: "lane" }];
    for (let at = queue.pop(); at; at = queue.pop()) {
      const key = endpointKey(at);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      if (at.kind === "sink") {
        reached.add(at.id);
      }
      queue.push(...(out.get(key) ?? []));
    }
    routes.set(laneId, reached);
  }
  return routes;
}

export type MergeRole = "closes" | "sum";

export function mergeRoles(
  graph: Pick<NodeGraph, "nodes" | "edges">,
  plan: EnginePlan
): Map<string, MergeRole> {
  const inChains = new Set(
    [...plan.lanes.values(), ...plan.units.values()].flatMap(
      (chain) => chain.nodes
    )
  );
  const inputs = new Map<string, number>();
  for (const cable of plan.cables.values()) {
    if (cable.to.kind === "sum" || cable.to.kind === "unit") {
      inputs.set(cable.to.id, (inputs.get(cable.to.id) ?? 0) + 1);
    }
  }
  const roles = new Map<string, MergeRole>();
  for (const node of graph.nodes) {
    if (node.type !== "merge") {
      continue;
    }
    const point =
      plan.modules.has(endpointKey({ id: node.id, kind: "sum" })) ||
      plan.units.has(node.id);
    if (point && (inputs.get(node.id) ?? 0) > 1) {
      roles.set(node.id, "sum");
    } else if (point || inChains.has(node.id)) {
      roles.set(node.id, "closes");
    }
  }
  return roles;
}

function effectsById(
  effects: readonly EffectConfig[],
  into = new Map<string, EffectConfig>()
): Map<string, EffectConfig> {
  for (const effect of effects) {
    into.set(effect.id, effect);
    if (isEffectContainer(effect)) {
      for (const chain of effect.chains) {
        effectsById(chain.effects, into);
      }
    }
  }
  return into;
}

const EMPTY_SOURCE_REASONS = {
  file: "The File is empty",
  platform: "The Track is empty",
  station: "The station slot is empty",
} as const;

function silentSource(node: GraphNode | undefined): string | null {
  if (node?.type === "deviceIn" && !isDeviceInLive(node)) {
    return "Pick the input's device first";
  }
  if (!isRadioSourceNode(node) || isRadioSourceLive(node)) {
    return null;
  }
  if (!node.data.radio) {
    return EMPTY_SOURCE_REASONS[node.type];
  }
  return isLocalFileGone(node.data.radio)
    ? "Pick the file again"
    : "The station is hidden";
}

function chainEffects(plan: EnginePlan) {
  const byId = new Map<string, EffectConfig>();
  const active = new Set<EffectConfig>();
  for (const chain of [...plan.lanes.values(), ...plan.units.values()]) {
    effectsById(chain.effects, byId);
    for (const effect of audibleEffects(chain.effects)) {
      active.add(effect);
    }
  }
  return { active, byId };
}

export function idleKeys(
  graph: Pick<NodeGraph, "nodes" | "edges">,
  plan: EnginePlan,
  bypasses: Readonly<Record<string, string>> = {}
): Map<string, string> {
  const { active, byId: inChain } = chainEffects(plan);
  const issues = new Map(
    plan.issues.map((issue) => [`${issue.target}:${issue.id}`, issue.message])
  );
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const idle = new Map<string, string>();
  const bound = new Set(
    [...plan.cables.values()].flatMap((cable) =>
      cable.kind === "key" ? cable.edges : []
    )
  );
  const reasonFor = (edge: GraphEdge): string | null => {
    if (edge.muted || edge.gain === 0) {
      return "This key is muted";
    }
    const effect = inChain.get(edge.target);
    if (!(bound.has(edge.id) && effect?.sidechain)) {
      return (
        issues.get(`node:${edge.target}`) ??
        silentSource(byId.get(edge.source)) ??
        issues.get(`node:${edge.source}`) ??
        "This key isn't used"
      );
    }
    if (!effect.enabled) {
      return "Switch the effect on to use its key";
    }
    if (!active.has(effect)) {
      return "Its branch is off, so the key isn't used";
    }
    return bypasses[effect.id]
      ? "The effects engine couldn't start, so the key isn't used"
      : null;
  };
  for (const edge of graph.edges) {
    if (parseHandleId(edge.targetHandle)?.kind !== "sidechain") {
      continue;
    }
    const reason = issues.get(`edge:${edge.id}`) ?? reasonFor(edge);
    if (reason) {
      idle.set(edge.id, reason);
    }
  }
  return idle;
}
