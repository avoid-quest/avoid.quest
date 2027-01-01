import type { EffectConfig } from "@/lib/audio/effects/types";
import {
  BROWSER_AUDIO_NAME,
  canShareTabAudio,
} from "@/lib/audio/playback/display-audio";
import type { Radio } from "@/lib/audio/playback/types";
import { PLATFORM_SOURCE_DEFINITIONS } from "@/lib/dj-library-sources";

import { bandCountOf, nodePorts, withBandCount } from "./branches";
import {
  createNodeEffectConfig,
  getNodeDefinition,
  isEffectNodeType,
  isShipped,
  NODE_DEFINITIONS,
  portHandleId,
} from "./catalogue";
import type { NodeDefinition, NodePort, PortKind } from "./catalogue";
import { compiledPlan } from "./compiled-plan";
import { endLabel, portName } from "./describe";
import {
  connectNodes,
  findStationNode,
  freshNodeId,
  insertNodeOnEdge,
  isSwappableType,
  newIssue,
  nextFxPosition,
  nextOutputPosition,
  nextStationPosition,
  reconnectCandidate,
  uniqueId,
  wireToSpeakers,
  withFxColumn,
} from "./graph-edits";
import {
  graphNodeSchema,
  isRadioSourceNode,
  NATIVE_NODE_TYPES,
  OUTPUT_NODE_TYPES,
  RADIO_SOURCE_NODE_TYPES,
  stripForType,
  TRACK_SEARCH_PLATFORMS,
} from "./schema";
import type {
  EffectNodeType,
  GraphEdge,
  GraphNode,
  NodeGraph,
  NodeType,
  TrackSearchPlatform,
} from "./schema";
import { buildNodeGraphFromTemplate, SPEAKERS_NODE_ID } from "./templates";
import type { NodeTemplateId, NodeTemplateSources } from "./templates";
import {
  connectionBaseline,
  connectionVerdict,
  kindsPatch,
  parseHandleId,
  prepareConnectionAnalysis,
  withConnectionProbe,
} from "./validate";
import type {
  Connection,
  ConnectionAnalysis,
  ValidateOptions,
  Verdict,
} from "./validate";

type Position = GraphNode["position"];

export type PaletteSection =
  | "modulators"
  | "sources"
  | "fx"
  | "routing"
  | "outputs"
  | "templates";

export type PaletteDevice = {
  deviceId: string;
  label: string;
  capture?: "display";
  sourceUrl?: string;
};

export type PaletteNodeEntry = {
  kind: "node";
  id: string;
  section: "sources" | "fx" | "routing" | "outputs" | "modulators";
  type: NodeType;
  name: string;
  radio?: Radio;
  searchPlatform?: TrackSearchPlatform;
  device?: PaletteDevice;
};

export type PaletteTemplateEntry = {
  kind: "template";
  id: string;
  section: "templates";
  template: NodeTemplateId;
  name: string;
  description: string;
};

export type PaletteEntry = PaletteNodeEntry | PaletteTemplateEntry;

export type PaletteFrom = {
  node: string;
  handle: string;
  type: "source" | "target";
};

export const PALETTE_TEMPLATES: readonly PaletteTemplateEntry[] = [
  {
    description: "One station slot wired to Speakers",
    id: "template:starter",
    kind: "template",
    name: "Starter",
    section: "templates",
    template: "starter",
  },
  {
    description: "Your enabled stations, each wired to Speakers",
    id: "template:start-from-multiple",
    kind: "template",
    name: "All my stations",
    section: "templates",
    template: "start-from-multiple",
  },
  {
    description: "A talk station ducks a music station while it speaks",
    id: "template:duck",
    kind: "template",
    name: "Duck",
    section: "templates",
    template: "duck",
  },
  {
    description: "Speakers only",
    id: "template:blank",
    kind: "template",
    name: "Blank",
    section: "templates",
    template: "blank",
  },
];

export function templatePatch(
  current: NodeGraph,
  template: NodeTemplateId,
  sources: Pick<NodeTemplateSources, "saved" | "session"> = {}
): NodeGraph {
  return {
    ...buildNodeGraphFromTemplate(template, {
      ...sources,
      levels: (radio) => {
        const station = findStationNode(current, radio);
        return station
          ? { muted: station.data.muted, volume: station.data.volume }
          : undefined;
      },
    }),
    viewport: current.viewport,
  };
}

const SECTION_OF = {
  control: "modulators",
  fx: "fx",
  output: "outputs",
  routing: "routing",
  source: "sources",
} as const;

const SECTION_ORDER = [
  "sources",
  "fx",
  "modulators",
  "routing",
  "outputs",
] as const;

const PLACE_ORDER: readonly NodeType[] = [
  "station",
  "platform",
  "file",
  "deviceIn",
  "AudioEffectComposite",
  "StereoComposite",
  "MidSideComposite",
  "FrequencySplit",
  "merge",
  "speakers",
  "deviceOut",
];

const DEFAULT_OUTPUT_ID = "default";

const NEW_BAND_COUNT = 3;

const PROBE_ID = "palette-probe";

function createEffect(type: EffectNodeType, id: string): EffectConfig {
  const effect = createNodeEffectConfig(type, id);
  if (effect.type === "AudioEffectComposite") {
    return {
      ...effect,
      chains: effect.chains.map((chain, index) => ({
        ...chain,
        name: `Branch ${index + 1}`,
      })),
    };
  }
  return effect.type === "FrequencySplit"
    ? withBandCount({ ...effect, crossoverFrequencies: [] }, NEW_BAND_COUNT)
    : effect;
}

export function createPaletteNode(
  type: NodeType,
  id: string,
  position: Position,
  radio: Radio | null = null,
  device: PaletteDevice | null = null,
  searchPlatform?: TrackSearchPlatform
): GraphNode | null {
  if (type === "station") {
    return {
      data: { muted: false, radio, strip: stripForType(type), volume: 1 },
      id,
      position,
      type,
    };
  }
  if (type === "file") {
    return {
      data: { muted: false, radio, strip: stripForType(type), volume: 1 },
      id,
      position,
      type,
    };
  }
  if (type === "platform") {
    return {
      data: {
        muted: false,
        radio,
        searchPlatform,
        strip: stripForType(type),
        volume: 1,
      },
      id,
      position,
      type,
    };
  }
  let data: Record<string, unknown> = {};
  if (isEffectNodeType(type)) {
    data = { effect: { ...createEffect(type, id), enabled: true } };
  } else if (device && (type === "deviceIn" || type === "deviceOut")) {
    data = {
      capture: device.capture,
      deviceId: device.deviceId,
      deviceLabel: device.label,
      sourceUrl: device.sourceUrl,
    };
  }
  const parsed = graphNodeSchema.safeParse({ data, id, position, type });
  return parsed.success ? parsed.data : null;
}

export function resetEffect(effect: EffectConfig): EffectConfig {
  const fresh = createEffect(effect.type, effect.id);
  const reset =
    fresh.type === "FrequencySplit" && effect.type === "FrequencySplit"
      ? withBandCount(
          { ...fresh, crossoverFrequencies: [] },
          bandCountOf(effect)
        )
      : fresh;
  return { ...reset, enabled: effect.enabled };
}

function withNode(graph: NodeGraph, node: GraphNode): NodeGraph {
  return { ...graph, nodes: [...graph.nodes, node] };
}

function facingPorts(
  graph: NodeGraph,
  node: GraphNode,
  from: PaletteFrom
): NodePort[] {
  const direction = from.type === "source" ? "in" : "out";
  return nodePorts(node, graph.edges).filter(
    (port) => port.direction === direction
  );
}

function cableBetween(
  from: PaletteFrom,
  node: string,
  port: NodePort
): Connection {
  return from.type === "source"
    ? {
        source: from.node,
        sourceHandle: from.handle,
        target: node,
        targetHandle: portHandleId(port),
      }
    : {
        source: node,
        sourceHandle: portHandleId(port),
        target: from.node,
        targetHandle: from.handle,
      };
}

function validCables(
  graph: NodeGraph,
  node: GraphNode,
  from: PaletteFrom,
  options?: ValidateOptions,
  baseline?: ReadonlySet<string> | ConnectionAnalysis,
  ports: readonly NodePort[] = nodePorts(node, graph.edges)
): Connection[] {
  if (node.id === from.node) {
    return [];
  }
  const direction = from.type === "source" ? "in" : "out";
  return ports
    .filter((port) => port.direction === direction)
    .map((port) => cableBetween(from, node.id, port))
    .filter((cable) => connectionVerdict(graph, cable, options, baseline).ok);
}

export function portKey(nodeId: string, handle: string): string {
  return `${nodeId} ${handle}`;
}

export function connectableHandles(
  graph: NodeGraph,
  from: PaletteFrom,
  options?: ValidateOptions,
  reconnecting?: GraphEdge
): Map<string, Verdict> {
  const verdicts = new Map<string, Verdict>();
  const baseline = connectionBaseline(graph, options);
  for (const node of graph.nodes) {
    const definition = getNodeDefinition(node.type);
    for (const port of nodePorts(node, graph.edges)) {
      if (isShipped(port.ship ?? definition.ship, options?.release ?? "v1")) {
        const cable = cableBetween(from, node.id, port);
        verdicts.set(
          portKey(node.id, portHandleId(port)),
          connectionVerdict(
            graph,
            reconnecting
              ? reconnectCandidate(graph, reconnecting, cable)
              : cable,
            options,
            baseline
          )
        );
      }
    }
  }
  return verdicts;
}

function speakersPresent(graph: NodeGraph): boolean {
  return graph.nodes.some((node) => node.type === "speakers");
}

const strip = (definition: NodeDefinition) =>
  definition.native
    ? NATIVE_NODE_TYPES.indexOf(definition.native)
    : NATIVE_NODE_TYPES.length;

const place = (definition: NodeDefinition) =>
  PLACE_ORDER.includes(definition.type)
    ? PLACE_ORDER.indexOf(definition.type)
    : PLACE_ORDER.length;

function byStripThenName(left: NodeDefinition, right: NodeDefinition) {
  return (
    strip(left) - strip(right) ||
    place(left) - place(right) ||
    (left.category === "fx" && right.category === "fx"
      ? left.name.localeCompare(right.name)
      : 0)
  );
}

function nodeTypesOnOffer(
  graph: NodeGraph,
  release: ValidateOptions["release"] = "v1"
): NodeType[] {
  const offered = Object.values(NODE_DEFINITIONS).filter(
    (definition) =>
      definition.category in SECTION_OF &&
      isShipped(definition.ship, release) &&
      !(definition.type === "speakers" && speakersPresent(graph))
  );
  return SECTION_ORDER.flatMap((section) =>
    offered
      .filter((definition) => SECTION_OF[definition.category] === section)
      .toSorted(byStripThenName)
      .map((definition) => definition.type)
  );
}

export type PaletteOptions = ValidateOptions & {
  availableEntries?: readonly PaletteEntry[];
  radios?: readonly Radio[];
  devices?: {
    inputs: readonly PaletteDevice[];
    outputs: readonly PaletteDevice[];
  };
  sinkSelection?: boolean;
  displayCapture?: boolean;
  from?: PaletteFrom | null;
  into?: string | null;
  swap?: string | null;
};

function fits(
  graph: NodeGraph,
  type: NodeType,
  { from, into, ...options }: PaletteOptions,
  analysis: ConnectionAnalysis | undefined,
  insertion?: NonNullable<Parameters<typeof insertNodeOnEdge>[4]>,
  available?: ReadonlySet<NodeType>
): boolean {
  if (available) {
    return available.has(type);
  }
  const connectionRequested = from || into;
  if (!connectionRequested) {
    return true;
  }
  const probe = createPaletteNode(type, PROBE_ID, { x: 0, y: 0 });
  if (!probe) {
    return false;
  }
  const probed = withNode(graph, probe);
  return from
    ? validCables(
        probed,
        probe,
        from,
        options,
        withConnectionProbe(
          analysis ?? prepareConnectionAnalysis(graph, options),
          probed,
          probe
        )
      ).length > 0
    : insertNodeOnEdge(
        probed,
        PROBE_ID,
        into ?? "",
        options,
        insertion && {
          ...insertion,
          cut: withConnectionProbe(
            insertion.cut,
            { ...probed, edges: insertion.cut.graph.edges },
            probe
          ),
          plan:
            options.release === "v2"
              ? compiledPlan(probed, options)
              : insertion.plan,
        }
      ).ok;
}

function paletteAnalysis(graph: NodeGraph, options: PaletteOptions) {
  const { availableEntries, from, into } = options;
  return {
    analysis:
      !availableEntries && (from || into)
        ? prepareConnectionAnalysis(graph, options)
        : undefined,
    available:
      availableEntries &&
      new Set(
        availableEntries.flatMap((entry) =>
          entry.kind === "node" ? [entry.type] : []
        )
      ),
    insertion:
      into && !availableEntries
        ? {
            cut: prepareConnectionAnalysis(
              {
                ...graph,
                edges: graph.edges.filter((edge) => edge.id !== into),
              },
              options
            ),
            plan: compiledPlan(graph, options),
          }
        : undefined,
  };
}

function stationEntries(radios: readonly Radio[]): PaletteNodeEntry[] {
  const listed = new Set<string>();
  const entries: PaletteNodeEntry[] = [];
  for (const radio of radios) {
    const id = `station:${String(radio.id ?? radio.streamUrl)}`;
    if (radio.enabled === false || listed.has(id)) {
      continue;
    }
    listed.add(id);
    entries.push({
      id,
      kind: "node",
      name: radio.name,
      radio,
      section: "sources",
      type: "station",
    });
  }
  return entries;
}

function addStations(entries: PaletteEntry[], radios: readonly Radio[]): void {
  const station = entries.findIndex((entry) => entry.id === "station");
  if (station !== -1) {
    const sources = entries.filter((entry) => entry.section === "sources");
    entries.splice(station + sources.length, 0, ...stationEntries(radios));
  }
}

export function trackChip(platform: TrackSearchPlatform) {
  const definition = PLATFORM_SOURCE_DEFINITIONS.find(
    (entry) => entry.pendingPlatform === platform
  );
  return {
    color: definition?.color ?? "#ff7700",
    description: definition?.radio.description ?? "",
    icon: definition?.icon ?? "search",
    name: definition?.radio.name ?? platform,
  };
}

function trackChipEntries(): PaletteNodeEntry[] {
  return TRACK_SEARCH_PLATFORMS.map((platform) => ({
    id: `platform:${platform}`,
    kind: "node",
    name: trackChip(platform).name,
    searchPlatform: platform,
    section: "sources",
    type: "platform",
  }));
}

function inputDeviceEntries(
  inputs: readonly PaletteDevice[]
): PaletteNodeEntry[] {
  return inputs.map((device) => ({
    device,
    id: `deviceIn:${device.deviceId}`,
    kind: "node",
    name: device.label,
    section: "sources",
    type: "deviceIn",
  }));
}

function outputDeviceEntries(
  outputs: readonly PaletteDevice[]
): PaletteNodeEntry[] {
  const { name } = getNodeDefinition("deviceOut");
  const others = outputs.filter(
    (device) => device.deviceId !== DEFAULT_OUTPUT_ID
  );
  if (others.length === 0) {
    return [
      {
        id: "deviceOut",
        kind: "node",
        name,
        section: "outputs",
        type: "deviceOut",
      },
    ];
  }
  return others.map((device) => ({
    device,
    id: `deviceOut:${device.deviceId}`,
    kind: "node",
    name: device.label,
    section: "outputs",
    type: "deviceOut",
  }));
}

function swapEntries(
  graph: NodeGraph,
  nodeId: string,
  release: ValidateOptions["release"]
): PaletteEntry[] {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!(node && isSwappableType(node.type))) {
    return [];
  }
  return nodeTypesOnOffer(graph, release)
    .filter((type) => isSwappableType(type) && type !== node.type)
    .map((type): PaletteNodeEntry => ({
      id: type,
      kind: "node",
      name: getNodeDefinition(type).name,
      section: "fx",
      type,
    }));
}

export function paletteEntries(
  graph: NodeGraph,
  {
    availableEntries,
    radios = [],
    devices = { inputs: [], outputs: [] },
    sinkSelection = false,
    displayCapture = canShareTabAudio(),
    from = null,
    into = null,
    swap = null,
    ...options
  }: PaletteOptions = {}
): PaletteEntry[] {
  if (swap) {
    return swapEntries(graph, swap, options.release);
  }
  const entries: PaletteEntry[] = [];
  const { analysis, available, insertion } = paletteAnalysis(graph, {
    ...options,
    availableEntries,
    from,
    into,
  });
  for (const type of nodeTypesOnOffer(graph, options.release)) {
    const definition = getNodeDefinition(type);
    const section = SECTION_OF[definition.category];
    if (
      (type === "deviceOut" && !sinkSelection) ||
      !fits(
        graph,
        type,
        { ...options, from, into },
        analysis,
        insertion,
        available
      )
    ) {
      continue;
    }
    if (type === "deviceOut") {
      entries.push(...outputDeviceEntries(devices.outputs));
      continue;
    }
    entries.push(
      { id: type, kind: "node", name: definition.name, section, type },
      ...(type === "platform" ? trackChipEntries() : []),
      ...(type === "deviceIn"
        ? [
            ...inputDeviceEntries(devices.inputs),
            ...(displayCapture ? [BROWSER_TAB_ENTRY] : []),
          ]
        : [])
    );
  }
  addStations(entries, radios);
  return from || into ? entries : [...entries, ...PALETTE_TEMPLATES];
}

const BROWSER_TAB_ENTRY: PaletteNodeEntry = {
  device: {
    capture: "display",
    deviceId: "display",
    label: BROWSER_AUDIO_NAME,
    sourceUrl: "",
  },
  id: "capture:browser-audio",
  kind: "node",
  name: BROWSER_AUDIO_NAME,
  section: "sources",
  type: "deviceIn",
};

function besideEverything(graph: NodeGraph): Position {
  if (graph.nodes.length === 0) {
    return { x: 0, y: 0 };
  }
  return {
    x: Math.max(...graph.nodes.map((node) => node.position.x)) + 280,
    y: Math.min(...graph.nodes.map((node) => node.position.y)),
  };
}

function isOutputType(type: NodeType): boolean {
  return OUTPUT_NODE_TYPES.some((output) => output === type);
}

function isRadioSourceType(type: NodeType): boolean {
  return RADIO_SOURCE_NODE_TYPES.some((source) => source === type);
}

function defaultPosition(graph: NodeGraph, type: NodeType): Position {
  if (isRadioSourceType(type) || type === "deviceIn") {
    return nextStationPosition(graph);
  }
  if (isOutputType(type)) {
    return nextOutputPosition(graph) ?? besideEverything(graph);
  }
  return nextFxPosition(graph) ?? besideEverything(graph);
}

function isFxColumnType(type: NodeType): boolean {
  return !(
    isRadioSourceType(type) ||
    type === "deviceIn" ||
    isOutputType(type)
  );
}

function nodeIdFor(graph: NodeGraph, type: NodeType): string {
  return type === "speakers"
    ? uniqueId(SPEAKERS_NODE_ID, new Set(graph.nodes.map((node) => node.id)))
    : freshNodeId(type);
}

export type AddPaletteNodeOptions = ValidateOptions & {
  position?: Position;
  from?: PaletteFrom | null;
  into?: string | null;
};

export function addPaletteNode(
  start: NodeGraph,
  entry: PaletteNodeEntry,
  { position, from = null, into = null, ...options }: AddPaletteNodeOptions = {}
): { graph: NodeGraph; nodeId: string | null; message?: string } {
  const graph =
    position || !isFxColumnType(entry.type) ? start : withFxColumn(start);
  const nodeId = nodeIdFor(graph, entry.type);
  const node = createPaletteNode(
    entry.type,
    nodeId,
    position ?? defaultPosition(start, entry.type),
    entry.radio ?? null,
    entry.device ?? null,
    entry.searchPlatform
  );
  if (!node) {
    return { graph: start, nodeId: null };
  }
  const added = withNode(graph, node);
  const issue = newIssue(graph, added, options);
  if (issue) {
    return { graph: start, message: issue.message, nodeId: null };
  }
  if (into) {
    const inserted = insertNodeOnEdge(added, nodeId, into, options);
    return { graph: inserted.ok ? inserted.graph : added, nodeId };
  }
  if (from) {
    const wired = validCables(added, node, from, options)
      .map((cable) => connectNodes(added, cable))
      .find((next) => !newIssue(added, next, options));
    return { graph: wired ?? added, nodeId };
  }
  if (
    isRadioSourceNode(node) ||
    (node.type === "deviceIn" && node.data.capture === "display")
  ) {
    const wired = { ...added, edges: wireToSpeakers(added, nodeId) };
    return {
      graph: newIssue(added, wired, options) ? added : wired,
      nodeId,
    };
  }
  return { graph: added, nodeId };
}

export function autoConnection(
  graph: NodeGraph,
  from: PaletteFrom,
  nodeId: string,
  options?: ValidateOptions,
  baseline?: ReadonlySet<string>
): Connection | null {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!node) {
    return null;
  }
  const cables = validCables(graph, node, from, options, baseline);
  const audio = cables.filter(
    (cable) => parseHandleId(cable.targetHandle)?.kind === "audio"
  );
  if (cables.length === 1 || audio.length === 1) {
    return (cables.length === 1 ? cables : audio)[0] ?? null;
  }
  if (from.type === "target") {
    return null;
  }
  const into = ({ targetHandle }: Connection) =>
    graph.edges.filter(
      (edge) => edge.target === nodeId && edge.targetHandle === targetHandle
    );
  const isBand = graph.nodes.some(
    ({ id, type }) => id === from.node && type === "FrequencySplit"
  );
  return (
    (isBand &&
      audio.find((cable) =>
        into(cable).some(({ source }) => source === from.node)
      )) ||
    (audio.find((cable) => into(cable).length === 0) ?? null)
  );
}

type Refusal = Extract<Verdict, { ok: false }>;

function noPortRefusal(
  graph: NodeGraph,
  from: PaletteFrom,
  node: GraphNode,
  kind: PortKind,
  options?: ValidateOptions,
  baseline?: ReadonlySet<string>
): string | null {
  const facing = from.type === "source" ? "in" : "out";
  const facingKind = facing === "out" && kind === "sidechain" ? "audio" : kind;
  const verdict = connectionVerdict(
    graph,
    cableBetween(from, node.id, {
      direction: facing,
      id: "main",
      kind: facingKind,
      label: "",
      max: 1,
    }),
    options,
    baseline
  );
  return !verdict.ok &&
    (verdict.code === "no-audio-in" || verdict.code === "no-out")
    ? verdict.message
    : null;
}

export function dropRefusal(
  graph: NodeGraph,
  from: PaletteFrom,
  nodeId: string,
  options?: ValidateOptions,
  baseline?: ReadonlySet<string>
): string | null {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  const kind = parseHandleId(from.handle)?.kind;
  if (!node || node.id === from.node || !kind) {
    return null;
  }
  const verdicts = facingPorts(graph, node, from)
    .filter((port) =>
      from.type === "source"
        ? kindsPatch(kind, port.kind)
        : kindsPatch(port.kind, kind)
    )
    .map((port) =>
      connectionVerdict(
        graph,
        cableBetween(from, node.id, port),
        options,
        baseline
      )
    );
  if (verdicts.length === 0) {
    return noPortRefusal(graph, from, node, kind, options, baseline);
  }
  const refusals = verdicts.filter(
    (verdict): verdict is Refusal => !verdict.ok
  );
  if (refusals.length < verdicts.length) {
    return null;
  }
  return (
    (refusals.find((refusal) => refusal.code !== "port-max") ?? refusals[0])
      ?.message ?? null
  );
}

export type DropOutcome = { connect: Connection } | { refuse: string | null };

export function dropOnNode(
  graph: NodeGraph,
  from: PaletteFrom,
  nodeId: string,
  port: string | null,
  options?: ValidateOptions
): DropOutcome {
  const baseline = connectionBaseline(graph, options);
  if (port) {
    const cable: Connection =
      from.type === "source"
        ? {
            source: from.node,
            sourceHandle: from.handle,
            target: nodeId,
            targetHandle: port,
          }
        : {
            source: nodeId,
            sourceHandle: port,
            target: from.node,
            targetHandle: from.handle,
          };
    const verdict = connectionVerdict(graph, cable, options, baseline);
    if (verdict.ok) {
      return { connect: cable };
    }
    if (verdict.code !== "port-max") {
      return { refuse: verdict.message };
    }
  }
  const cable = autoConnection(graph, from, nodeId, options, baseline);
  if (cable) {
    return { connect: cable };
  }
  return { refuse: dropRefusal(graph, from, nodeId, options, baseline) };
}

export type ConnectTarget = {
  key: string;
  label: string;
  connection: Connection;
};

export type ConnectPort = {
  handle: string;
  label: string;
  targets: ConnectTarget[];
};

export function connectPorts(
  graph: NodeGraph,
  nodeId: string,
  options?: ValidateOptions
): ConnectPort[] {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!node) {
    return [];
  }
  const ports: ConnectPort[] = [];
  const baseline = connectionBaseline(graph, options);
  const edgesBySource = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    const edges = edgesBySource.get(edge.source) ?? [];
    edges.push(edge);
    edgesBySource.set(edge.source, edges);
  }
  const portsByNode = new Map(
    graph.nodes.map((other) => [
      other.id,
      nodePorts(other, edgesBySource.get(other.id) ?? []),
    ])
  );
  for (const port of portsByNode.get(node.id) ?? []) {
    const from: PaletteFrom = {
      handle: portHandleId(port),
      node: node.id,
      type: port.direction === "out" ? "source" : "target",
    };
    const targets = graph.nodes.flatMap((other) =>
      validCables(
        graph,
        other,
        from,
        options,
        baseline,
        portsByNode.get(other.id)
      ).map((connection) => {
        const handle =
          from.type === "source"
            ? connection.targetHandle
            : connection.sourceHandle;
        return {
          connection,
          key: `${other.id} ${handle}`,
          label: endLabel(other, handle),
        };
      })
    );
    if (targets.length > 0) {
      ports.push({ handle: from.handle, label: portName(port), targets });
    }
  }
  return ports;
}

export function rewireTargets(
  graph: NodeGraph,
  edgeId: string,
  end: "source" | "target",
  options?: ValidateOptions
): (ConnectTarget & { reason: string | null })[] {
  const edge = graph.edges.find((entry) => entry.id === edgeId);
  if (!edge) {
    return [];
  }
  const without = {
    ...graph,
    edges: graph.edges.filter((entry) => entry.id !== edgeId),
  };
  const baseline = connectionBaseline(without, options);
  const fixed = parseHandleId(
    edge[end === "source" ? "targetHandle" : "sourceHandle"]
  )?.kind;
  const canTake = (port: NodePort) =>
    fixed !== undefined &&
    (end === "source"
      ? port.direction === "out" && kindsPatch(port.kind, fixed)
      : port.direction === "in" && kindsPatch(fixed, port.kind));
  return graph.nodes.flatMap((node) =>
    nodePorts(node, graph.edges)
      .filter(canTake)
      .map((port) => {
        const handle = portHandleId(port);
        const connection: Connection = {
          source: end === "source" ? node.id : edge.source,
          sourceHandle: end === "source" ? handle : edge.sourceHandle,
          target: end === "target" ? node.id : edge.target,
          targetHandle: end === "target" ? handle : edge.targetHandle,
        };
        const verdict = connectionVerdict(
          without,
          connection,
          options,
          baseline
        );
        return {
          connection,
          key: `${node.id} ${handle}`,
          label: endLabel(node, handle),
          reason: verdict.ok ? null : verdict.message,
        };
      })
  );
}
