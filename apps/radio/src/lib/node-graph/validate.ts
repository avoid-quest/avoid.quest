import { findPort, getNodeDefinition, isShipped } from "./catalogue";
import type {
  NodeDefinition,
  NodePort,
  PortDirection,
  PortKind,
  ShipLevel,
} from "./catalogue";
import {
  connectionKey,
  connectionParameter,
  modulationParameters,
} from "./modulation-parameters";
import type { GraphEdge, GraphNode, NodeGraph } from "./schema";

export type IssueCode =
  | "modulation-target"
  | "unshipped"
  | "missing-node"
  | "bad-handle"
  | "unknown-port"
  | "self-loop"
  | "no-audio-in"
  | "no-out"
  | "kind-mismatch"
  | "audio-to-control"
  | "duplicate-edge"
  | "port-max"
  | "one-speakers"
  | "feedback-needs-loop"
  | "control-cycle"
  | "split-depth"
  | "split-branches"
  | "key-enclosed";

export type Issue = {
  code: IssueCode;
  message: string;
  target: "node" | "edge";
  id: string;
};

export type ValidateOptions = {
  release?: ShipLevel;
};

export type Connection = {
  id?: string;
  parameter?: string;
  source: string;
  sourceHandle: string | null | undefined;
  target: string;
  targetHandle: string | null | undefined;
};

type ValidatableGraph = Pick<NodeGraph, "nodes" | "edges">;

export type ParsedHandle = {
  direction: PortDirection;
  kind: PortKind;
  name: string;
};

const PORT_KINDS: readonly PortKind[] = [
  "audio",
  "sidechain",
  "control",
  "midi",
];

export function parseHandleId(
  handle: string | null | undefined
): ParsedHandle | null {
  const [direction, kindName, name, ...rest] = (handle ?? "").split(":");
  const kind = PORT_KINDS.find((known) => known === kindName);
  if (
    (direction !== "in" && direction !== "out") ||
    !kind ||
    !name ||
    rest.length > 0
  ) {
    return null;
  }
  return { direction, kind, name };
}

export type WiredEdge = {
  edge: GraphEdge;
  from: NodePort;
  to: NodePort;
};

type Context = {
  graph: ValidatableGraph;
  nodes: Map<string, GraphNode>;
  release: ShipLevel;
  issues: Issue[];
};

function nodeIssue(
  context: Context,
  node: GraphNode,
  code: IssueCode,
  message: string
): void {
  context.issues.push({ code, id: node.id, message, target: "node" });
}

function edgeIssue(
  context: Context,
  edge: GraphEdge,
  code: IssueCode,
  message: string
): void {
  context.issues.push({ code, id: edge.id, message, target: "edge" });
}

function definitionOf(node: GraphNode): NodeDefinition {
  return getNodeDefinition(node.type);
}

function checkNodes(context: Context): void {
  let speakers = 0;
  for (const node of context.graph.nodes) {
    const definition = definitionOf(node);
    if (!isShipped(definition.ship, context.release)) {
      nodeIssue(
        context,
        node,
        "unshipped",
        `${definition.name} isn't available yet`
      );
    }
    if (node.type === "speakers") {
      speakers += 1;
      if (speakers > 1) {
        nodeIssue(context, node, "one-speakers", "A patch has one Speakers");
      }
    }
  }
}

function isInactiveBand(node: GraphNode, port: NodePort): boolean {
  if (node.type !== "FrequencySplit" || port.direction !== "out") {
    return false;
  }
  const { effect } = node.data;
  if (effect.type !== "FrequencySplit") {
    return false;
  }
  const band = Number.parseInt(port.id.split("-").at(-1) ?? "", 10);
  return band > effect.crossoverFrequencies.length + 1;
}

function resolvePort(
  node: GraphNode,
  handle: string,
  direction: PortDirection
): NodePort | "bad-handle" | "unknown-port" {
  const parsed = parseHandleId(handle);
  if (!parsed || parsed.direction !== direction) {
    return "bad-handle";
  }
  const port = findPort(node.type, direction, parsed.kind, parsed.name);
  return port && !isInactiveBand(node, port) ? port : "unknown-port";
}

function kindIssue(
  from: PortKind,
  to: PortKind
): { code: IssueCode; message: string } | null {
  if (from === "audio" && (to === "audio" || to === "sidechain")) {
    return null;
  }
  if (from === to && from !== "sidechain") {
    return null;
  }
  if (from === "audio" && to === "control") {
    return { code: "audio-to-control", message: "Audio can't turn a knob" };
  }
  const message: Record<PortKind, string> = {
    audio: "Only sound goes in here",
    control: "Only a control cable turns this knob",
    midi: "Only MIDI goes in here",
    sidechain: "Only audio can key this effect",
  };
  return { code: "kind-mismatch", message: message[to] };
}

export function kindsPatch(from: PortKind, to: PortKind): boolean {
  return kindIssue(from, to) === null;
}

function endIssue(
  source: GraphNode,
  target: GraphNode,
  targetHandle: string
): { code: IssueCode; message: string } | null {
  const into = definitionOf(target);
  const kind = parseHandleId(targetHandle)?.kind;
  if (into.source && (kind === "audio" || kind === "sidechain")) {
    const article = STARTS_WITH_VOWEL.test(into.name) ? "An" : "A";
    return {
      code: "no-audio-in",
      message: `${article} ${into.name} makes its own sound and takes no audio in`,
    };
  }
  const outOf = definitionOf(source);
  if (outOf.category === "output") {
    const where = BARE_OUTPUT_NAMES.has(source.type)
      ? outOf.name
      : `${STARTS_WITH_VOWEL.test(outOf.name) ? "an" : "a"} ${outOf.name}`;
    return {
      code: "no-out",
      message: `The sound ends at ${where}; it has no output`,
    };
  }
  return null;
}

const STARTS_WITH_VOWEL = /^[AEIOU]/u;

const BARE_OUTPUT_NAMES: ReadonlySet<GraphNode["type"]> = new Set([
  "speakers",
  "headphones",
]);

export const SELF_LOOP_MESSAGE = "A module can't feed itself";

function wireEdge(context: Context, edge: GraphEdge): WiredEdge | null {
  const source = context.nodes.get(edge.source);
  const target = context.nodes.get(edge.target);
  if (!(source && target)) {
    edgeIssue(context, edge, "missing-node", "Cable points at a missing node");
    return null;
  }
  const from = resolvePort(source, edge.sourceHandle, "out");
  const to = resolvePort(target, edge.targetHandle, "in");
  if (from === "bad-handle" || to === "bad-handle") {
    edgeIssue(context, edge, "bad-handle", "Cable has a malformed port id");
    return null;
  }
  if (source === target && source.type !== "loop") {
    edgeIssue(context, edge, "self-loop", SELF_LOOP_MESSAGE);
    return null;
  }
  const end = endIssue(source, target, edge.targetHandle);
  if (end) {
    edgeIssue(context, edge, end.code, end.message);
    return null;
  }
  if (from === "unknown-port" || to === "unknown-port") {
    edgeIssue(context, edge, "unknown-port", "Cable points at a missing port");
    return null;
  }
  const unshipped = [from, to].find(
    (port) => port.ship && !isShipped(port.ship, context.release)
  );
  if (unshipped) {
    edgeIssue(
      context,
      edge,
      "unshipped",
      `${unshipped.label} isn't available yet`
    );
    return null;
  }
  const kind = kindIssue(from.kind, to.kind);
  if (kind) {
    edgeIssue(context, edge, kind.code, kind.message);
    return null;
  }
  if (to.kind === "control" && to.id === "parameter") {
    const parameters = modulationParameters(target);
    if (
      parameters.length === 0 ||
      (edge.parameter !== undefined &&
        !parameters.some((parameter) => parameter.key === edge.parameter))
    ) {
      edgeIssue(
        context,
        edge,
        "modulation-target",
        "Choose a numeric parameter this module can modulate"
      );
      return null;
    }
  }
  return { edge, from, to };
}

function fullMessage(port: NodePort): string {
  const side = port.direction === "in" ? "input" : "output";
  return port.max === 1
    ? `This ${side} takes one cable`
    : `This ${side} is full (${port.max} cables)`;
}

type CheckedEdges = {
  wired: WiredEdge[];
  full: { wire: WiredEdge; port: NodePort }[];
};

function checkEdges(context: Context): CheckedEdges {
  const wired: WiredEdge[] = [];
  const full: CheckedEdges["full"] = [];
  const cables = new Set<string>();
  const portCounts = new Map<string, number>();
  for (const edge of context.graph.edges) {
    const result = wireEdge(context, edge);
    if (!result) {
      continue;
    }
    const cable = connectionKey(context.graph, edge);
    if (cables.has(cable)) {
      edgeIssue(context, edge, "duplicate-edge", "These are already connected");
      continue;
    }
    const ends = [
      { key: `${edge.source}\u0000${edge.sourceHandle}`, port: result.from },
      { key: `${edge.target}\u0000${edge.targetHandle}`, port: result.to },
    ];
    const filled = ends.find(
      ({ key, port }) => (portCounts.get(key) ?? 0) >= port.max
    );
    if (filled) {
      full.push({ port: filled.port, wire: result });
      continue;
    }
    cables.add(cable);
    for (const { key } of ends) {
      portCounts.set(key, (portCounts.get(key) ?? 0) + 1);
    }
    wired.push(result);
  }
  return { full, wired };
}

type TarjanFrame = { id: string; next: number };

class TarjanSearch {
  private readonly index = new Map<string, number>();
  private readonly low = new Map<string, number>();
  private readonly stack: string[] = [];
  private readonly onStack = new Set<string>();
  private counter = 0;
  readonly cycles: string[][] = [];

  private readonly adjacency: ReadonlyMap<string, readonly string[]>;
  private readonly selfLoops: ReadonlySet<string>;

  constructor(
    adjacency: ReadonlyMap<string, readonly string[]>,
    selfLoops: ReadonlySet<string>
  ) {
    this.adjacency = adjacency;
    this.selfLoops = selfLoops;
  }

  run(start: string): void {
    if (this.index.has(start)) {
      return;
    }
    this.visit(start);
    const frames: TarjanFrame[] = [{ id: start, next: 0 }];
    let frame = frames.at(-1);
    while (frame) {
      const neighbour = this.adjacency.get(frame.id)?.[frame.next];
      if (neighbour === undefined) {
        frames.pop();
        this.finish(frame, frames.at(-1));
      } else {
        frame.next += 1;
        this.step(frame, neighbour, frames);
      }
      frame = frames.at(-1);
    }
  }

  private visit(id: string): void {
    this.index.set(id, this.counter);
    this.low.set(id, this.counter);
    this.counter += 1;
    this.stack.push(id);
    this.onStack.add(id);
  }

  private lower(id: string, value: number | undefined): void {
    this.low.set(id, Math.min(this.low.get(id) ?? 0, value ?? 0));
  }

  private step(frame: TarjanFrame, neighbour: string, frames: TarjanFrame[]) {
    if (!this.index.has(neighbour)) {
      this.visit(neighbour);
      frames.push({ id: neighbour, next: 0 });
    } else if (this.onStack.has(neighbour)) {
      this.lower(frame.id, this.index.get(neighbour));
    }
  }

  private finish(frame: TarjanFrame, parent: TarjanFrame | undefined): void {
    if (parent) {
      this.lower(parent.id, this.low.get(frame.id));
    }
    if (this.low.get(frame.id) !== this.index.get(frame.id)) {
      return;
    }
    const component: string[] = [];
    let id = this.stack.pop();
    while (id !== undefined) {
      this.onStack.delete(id);
      component.push(id);
      id = id === frame.id ? undefined : this.stack.pop();
    }
    if (component.length > 1 || this.selfLoops.has(frame.id)) {
      this.cycles.push(component);
    }
  }
}

export function findCycles(
  nodeIds: readonly string[],
  edges: readonly { source: string; target: string }[]
): string[][] {
  const adjacency = new Map<string, string[]>();
  const selfLoops = new Set<string>();
  for (const { source, target } of edges) {
    const targets = adjacency.get(source) ?? [];
    targets.push(target);
    adjacency.set(source, targets);
    if (source === target) {
      selfLoops.add(source);
    }
  }
  const search = new TarjanSearch(adjacency, selfLoops);
  for (const id of nodeIds) {
    search.run(id);
  }
  return search.cycles;
}

const FEEDBACK: Record<"audio" | "control", [IssueCode, string]> = {
  audio: ["feedback-needs-loop", "That would feed the sound back into itself"],
  control: ["control-cycle", "That would feed the control back into itself"],
};

function reaches(
  edges: readonly WiredEdge[],
  from: string,
  to: string
): boolean {
  const next = new Map<string, string[]>();
  for (const { edge } of edges) {
    next.set(edge.source, [...(next.get(edge.source) ?? []), edge.target]);
  }
  const seen = new Set([to]);
  const queue = [to];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (id === from) {
      return true;
    }
    for (const target of next.get(id) ?? []) {
      if (!seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return false;
}

function checkCycles(
  context: Context,
  { wired, full }: CheckedEdges
): WiredEdge[] {
  const rejected = new Set<WiredEdge>();
  const nodeIds = context.graph.nodes.map((node) => node.id);
  const isLoop = (id: string) => context.nodes.get(id)?.type === "loop";
  const inCycles = (kind: "audio" | "control") => (wire: WiredEdge) =>
    wire.from.kind === kind &&
    (wire.to.kind === kind ||
      (kind === "audio" && wire.to.kind === "sidechain")) &&
    !(
      kind === "audio" &&
      (isLoop(wire.edge.source) || isLoop(wire.edge.target))
    );
  for (const kind of ["audio", "control"] as const) {
    const [code, message] = FEEDBACK[kind];
    let remaining = wired.filter(inCycles(kind));
    let cycles = findCycles(
      nodeIds,
      remaining.map(({ edge }) => edge)
    );
    while (cycles.length > 0) {
      for (const cycle of cycles) {
        const members = new Set(cycle);
        const closing = remaining
          .filter(
            ({ edge }) => members.has(edge.source) && members.has(edge.target)
          )
          .at(-1);
        if (!closing) {
          continue;
        }
        rejected.add(closing);
        edgeIssue(context, closing.edge, code, message);
      }
      remaining = remaining.filter((wire) => !rejected.has(wire));
      cycles = findCycles(
        nodeIds,
        remaining.map(({ edge }) => edge)
      );
    }
  }
  const kept = wired.filter((wire) => !rejected.has(wire));
  for (const { wire, port } of full) {
    const kind = (["audio", "control"] as const).find((entry) =>
      inCycles(entry)(wire)
    );
    if (
      kind &&
      reaches(kept.filter(inCycles(kind)), wire.edge.source, wire.edge.target)
    ) {
      const [code, message] = FEEDBACK[kind];
      edgeIssue(context, wire.edge, code, message);
    } else {
      edgeIssue(context, wire.edge, "port-max", fullMessage(port));
    }
  }
  return kept;
}

function audioInputs(wired: readonly WiredEdge[]): Map<string, string[]> {
  const inputs = new Map<string, string[]>();
  for (const { edge, to } of wired) {
    if (to.kind === "audio") {
      const sources = inputs.get(edge.target) ?? [];
      sources.push(edge.source);
      inputs.set(edge.target, sources);
    }
  }
  return inputs;
}

export function liveAudioNodes(
  exits: readonly WiredEdge[],
  inner: readonly WiredEdge[]
): Set<string> {
  const inputs = audioInputs(inner);
  const live = new Set<string>();
  const queue = exits.map(({ edge }) => edge.source);
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (live.has(id)) {
      continue;
    }
    live.add(id);
    queue.push(...(inputs.get(id) ?? []));
  }
  return live;
}

export type GraphAnalysis = {
  issues: Issue[];
  wired: WiredEdge[];
  checked?: CheckedEdges;
};

export function analyseGraph(
  graph: ValidatableGraph,
  { release = "v1" }: ValidateOptions = {}
): GraphAnalysis {
  const context: Context = {
    graph,
    issues: [],
    nodes: new Map(graph.nodes.map((node) => [node.id, node])),
    release,
  };
  checkNodes(context);
  const checked = checkEdges(context);
  const wired = checkCycles(context, checked);
  return { checked, issues: context.issues, wired };
}

export function parameterCables(
  graph: Pick<NodeGraph, "nodes" | "edges">,
  analysis = analyseGraph(graph)
): GraphEdge[] {
  const { wired, issues } = analysis;
  const refusedEdges = new Set(
    issues.filter((issue) => issue.target === "edge").map((issue) => issue.id)
  );
  const refusedNodes = new Set(
    issues.filter((issue) => issue.target === "node").map((issue) => issue.id)
  );
  return wired
    .filter(
      ({ edge }) =>
        edge.targetHandle === "in:control:parameter" &&
        !refusedEdges.has(edge.id) &&
        !refusedNodes.has(edge.source) &&
        !refusedNodes.has(edge.target)
    )
    .map(({ edge }) => edge);
}

export function validate(
  graph: ValidatableGraph,
  options?: ValidateOptions
): Issue[] {
  return analyseGraph(graph, options).issues;
}

function issueKey(issue: Issue): string {
  return `${issue.code}\u0000${issue.target}\u0000${issue.id}`;
}

export const CANDIDATE_EDGE_ID = "candidate";

function candidateEdgeId(graph: ValidatableGraph): string {
  const taken = new Set(graph.edges.map((edge) => edge.id));
  let id = CANDIDATE_EDGE_ID;
  for (let suffix = 1; taken.has(id); suffix += 1) {
    id = `${CANDIDATE_EDGE_ID}-${suffix}`;
  }
  return id;
}

export type ConnectionAnalysis = {
  graph: ValidatableGraph;
  baseline: ReadonlySet<string>;
  nodes: Map<string, GraphNode>;
  wired: readonly WiredEdge[];
  cables: ReadonlySet<string>;
  counts: ReadonlyMap<string, number>;
};
const connectionAnalyses = new WeakMap<
  ValidatableGraph,
  Map<string, ConnectionAnalysis>
>();

export function prepareConnectionAnalysis(
  graph: ValidatableGraph,
  options?: ValidateOptions
): ConnectionAnalysis {
  const release = options?.release ?? "v1";
  const variants =
    connectionAnalyses.get(graph) ?? new Map<string, ConnectionAnalysis>();
  const cached = variants.get(release);
  if (cached) {
    return cached;
  }
  const { checked, issues, wired } = analyseGraph(graph, options);
  const portWires = checked?.wired ?? wired;
  const counts = new Map<string, number>();
  for (const { edge } of portWires) {
    for (const key of [
      `${edge.source}\u0000${edge.sourceHandle}`,
      `${edge.target}\u0000${edge.targetHandle}`,
    ]) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const prepared: ConnectionAnalysis = {
    baseline: new Set(issues.map(issueKey)),
    cables: new Set(portWires.map(({ edge }) => connectionKey(graph, edge))),
    counts,
    graph,
    nodes: new Map(graph.nodes.map((node) => [node.id, node])),
    wired,
  };
  variants.set(release, prepared);
  connectionAnalyses.set(graph, variants);
  return prepared;
}

export function withConnectionProbe(
  analysis: ConnectionAnalysis,
  graph: ValidatableGraph,
  probe: GraphNode
): ConnectionAnalysis {
  const nodes = new Map(analysis.nodes);
  nodes.set(probe.id, probe);
  return { ...analysis, graph, nodes };
}

export function connectionBaseline(
  graph: ValidatableGraph,
  options?: ValidateOptions
): ReadonlySet<string> {
  return prepareConnectionAnalysis(graph, options).baseline;
}

function quickConnectionIssues(
  analysis: ConnectionAnalysis,
  candidate: GraphEdge,
  options?: ValidateOptions
): Issue[] | null {
  const context: Context = {
    graph: analysis.graph,
    issues: [],
    nodes: analysis.nodes,
    release: options?.release ?? "v1",
  };
  const wire = wireEdge(context, candidate);
  if (!wire) {
    return context.issues;
  }
  if (analysis.cables.has(connectionKey(analysis.graph, candidate))) {
    edgeIssue(
      context,
      candidate,
      "duplicate-edge",
      "These are already connected"
    );
    return context.issues;
  }
  const full = [
    {
      key: `${candidate.source}\u0000${candidate.sourceHandle}`,
      port: wire.from,
    },
    {
      key: `${candidate.target}\u0000${candidate.targetHandle}`,
      port: wire.to,
    },
  ].find(({ key, port }) => (analysis.counts.get(key) ?? 0) >= port.max);
  if (!full) {
    return null;
  }
  const isLoop = (id: string) => analysis.nodes.get(id)?.type === "loop";
  const inCycles = (kind: "audio" | "control") => (entry: WiredEdge) =>
    entry.from.kind === kind &&
    (entry.to.kind === kind ||
      (kind === "audio" && entry.to.kind === "sidechain")) &&
    !(
      kind === "audio" &&
      (isLoop(entry.edge.source) || isLoop(entry.edge.target))
    );
  const feedbackKind = (["audio", "control"] as const).find((entry) =>
    inCycles(entry)(wire)
  );
  if (
    feedbackKind &&
    reaches(
      analysis.wired.filter(inCycles(feedbackKind)),
      candidate.source,
      candidate.target
    )
  ) {
    const [code, message] = FEEDBACK[feedbackKind];
    edgeIssue(context, candidate, code, message);
  } else {
    edgeIssue(context, candidate, "port-max", fullMessage(full.port));
  }
  return context.issues;
}

export function validateConnection(
  graph: ValidatableGraph,
  connection: Connection,
  options?: ValidateOptions,
  baseline?: ReadonlySet<string> | ConnectionAnalysis
): Issue[] {
  if (
    connection.id !== undefined &&
    graph.edges.some((edge) => edge.id === connection.id)
  ) {
    return [
      {
        code: "duplicate-edge",
        id: connection.id,
        message: "That cable id is already taken",
        target: "edge",
      },
    ];
  }
  const candidate: GraphEdge = {
    gain: 1,
    id: connection.id ?? candidateEdgeId(graph),
    muted: false,
    parameter: connectionParameter(graph, connection),
    source: connection.source,
    sourceHandle: connection.sourceHandle ?? "",
    target: connection.target,
    targetHandle: connection.targetHandle ?? "",
  };
  const analysis =
    baseline && "graph" in baseline
      ? baseline
      : prepareConnectionAnalysis(graph, options);
  const quick = quickConnectionIssues(analysis, candidate, options);
  if (quick) {
    return quick;
  }
  const before =
    baseline && !("graph" in baseline) ? baseline : analysis.baseline;
  return validate(
    { ...graph, edges: [...graph.edges, candidate] },
    options
  ).filter(
    (issue) =>
      (issue.target === "edge" && issue.id === candidate.id) ||
      !before.has(issueKey(issue))
  );
}

export type Verdict =
  | { ok: true }
  | { ok: false; code: IssueCode; message: string };

export const SAME_SIDE_MESSAGE = "A cable runs from an output to an input";

export function connectionVerdict(
  graph: ValidatableGraph,
  connection: Connection,
  options?: ValidateOptions,
  baseline?: ReadonlySet<string> | ConnectionAnalysis
): Verdict {
  const source = parseHandleId(connection.sourceHandle);
  const target = parseHandleId(connection.targetHandle);
  if (source?.direction === "in" || target?.direction === "out") {
    return { code: "bad-handle", message: SAME_SIDE_MESSAGE, ok: false };
  }
  const issues = validateConnection(graph, connection, options, baseline);
  const refusal = issues.find((issue) => issue.target === "edge") ?? issues[0];
  return refusal
    ? { code: refusal.code, message: refusal.message, ok: false }
    : { ok: true };
}
