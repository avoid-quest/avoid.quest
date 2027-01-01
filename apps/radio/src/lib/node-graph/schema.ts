import {
  findEffectInTree,
  isEffectContainer,
} from "@avoid.quest/media/opendaw";
import type { OpenDawEffectOfType } from "@avoid.quest/media/opendaw";
import { z } from "zod";

import { nodeEffectConfigSchema } from "@/lib/audio/effects/effect-config-schema";
import { convertRetiredNodes } from "@/lib/audio/effects/retired-effects";
import { EFFECT_TYPES } from "@/lib/audio/effects/types";
import type { MidiTransform } from "@/lib/midi/types";

import {
  isModulationType,
  MODULATION_DATA_SCHEMAS,
  MODULATION_NODE_TYPES,
  normalizeModulationData,
} from "./modulation-schema";
import type { ModulationNodeType } from "./modulation-schema";

export const NODE_GRAPH_VERSION = 3;

export const MAX_EDGE_GAIN = 4;

export const FILTER_PARAM_BOUNDS = {
  frequency: { max: 20_000, min: 20 },
  Q: { max: 30, min: 0.1 },
};

export const SOURCE_NODE_TYPES = [
  "station",
  "file",
  "deviceIn",
  "platform",
  "static",
] as const;

export const RADIO_SOURCE_NODE_TYPES = ["station", "platform", "file"] as const;

export type RadioSourceNodeType = (typeof RADIO_SOURCE_NODE_TYPES)[number];

export const TRACK_SEARCH_PLATFORMS = [
  "youtube",
  "soundcloud",
  "bandcamp",
  "mixcloud",
  "radio-shows",
] as const;

export const TRACK_SEARCH_PROVIDERS = [
  ...TRACK_SEARCH_PLATFORMS,
  "radio-browser",
  "radiogarden",
  "local",
] as const;

export type TrackSearchPlatform = (typeof TRACK_SEARCH_PROVIDERS)[number];

export const NATIVE_NODE_TYPES = [
  "filter",
  "pan",
  "gain",
  "crossfade",
] as const;

export const EFFECT_NODE_TYPES = EFFECT_TYPES;

export const ROUTING_NODE_TYPES = [
  "merge",
  "send",
  "return",
  "muteSolo",
  "dial",
  "loop",
  "tapeWarp",
] as const;

export const CONTROL_NODE_TYPES = [
  ...MODULATION_NODE_TYPES,
  "titleTrigger",
  "sundial",
] as const;

export const OUTPUT_NODE_TYPES = [
  "speakers",
  "scope",
  "headphones",
  "deviceOut",
  "recorder",
] as const;

export const NODE_TYPES = [
  ...SOURCE_NODE_TYPES,
  ...NATIVE_NODE_TYPES,
  ...EFFECT_NODE_TYPES,
  ...ROUTING_NODE_TYPES,
  ...CONTROL_NODE_TYPES,
  ...OUTPUT_NODE_TYPES,
] as const;

export type NodeType = (typeof NODE_TYPES)[number];
export type EffectNodeType = (typeof EFFECT_NODE_TYPES)[number];

const TYPED_NODE_TYPES = [
  ...RADIO_SOURCE_NODE_TYPES,
  "deviceIn",
  "speakers",
  "deviceOut",
  ...NATIVE_NODE_TYPES,
  ...EFFECT_NODE_TYPES,
  "merge",
  "loop",
  "tapeWarp",
  ...MODULATION_NODE_TYPES,
] as const satisfies readonly NodeType[];

const LOOSE_NODE_TYPES = NODE_TYPES.filter(
  (type): type is Exclude<NodeType, (typeof TYPED_NODE_TYPES)[number]> =>
    !TYPED_NODE_TYPES.some((typed) => typed === type)
);

const unitSchema = z.number().min(0).max(1);

const stationRadioSchema = z.looseObject({
  id: z.union([z.string(), z.number()]).optional(),
  name: z.string(),
  streamUrl: z.string(),
});

const positionSchema = z.object({ x: z.number(), y: z.number() });

const nodeBase = {
  id: z.string().min(1),
  pinned: z.boolean().optional(),
  position: positionSchema,
};

export const STRIP_TRIM_DB = { max: 12, min: -24 } as const;

export const STRIP_SPEED = { max: 2, min: 0.5 } as const;

const stripCommon = {
  pan: z.number().min(-1).max(1).default(0),
  solo: z.boolean().default(false),
  trimDb: z.number().min(STRIP_TRIM_DB.min).max(STRIP_TRIM_DB.max).default(0),
};

const stationStripSchema = z.object(stripCommon);

const mediaStripSchema = z.object({
  ...stripCommon,
  cue: z.number().min(0).nullable().default(null),
  cueListen: z.boolean().default(false),
  keyLock: z.boolean().default(true),
  loop: z.boolean().default(false),
  speed: z.number().min(STRIP_SPEED.min).max(STRIP_SPEED.max).default(1),
});

const inputStripSchema = z.object({
  ...stripCommon,
  monitor: z.boolean().default(false),
});

export type StationStrip = z.infer<typeof stationStripSchema>;
export type MediaStrip = z.infer<typeof mediaStripSchema>;
export type InputStrip = z.infer<typeof inputStripSchema>;
export type SourceStrip = StationStrip | MediaStrip | InputStrip;

export const DEFAULT_STATION_STRIP: StationStrip = {
  pan: 0,
  solo: false,
  trimDb: 0,
};

export const DEFAULT_MEDIA_STRIP: MediaStrip = {
  ...DEFAULT_STATION_STRIP,
  cue: null,
  cueListen: false,
  keyLock: true,
  loop: false,
  speed: 1,
};

export const DEFAULT_INPUT_STRIP: InputStrip = {
  ...DEFAULT_STATION_STRIP,
  monitor: false,
};

const radioSourceData = {
  muted: z.boolean().default(false),
  radio: stationRadioSchema.nullable().default(null),
  volume: unitSchema.default(1),
};

const stationNodeSchema = z.object({
  ...nodeBase,
  data: z.object({
    ...radioSourceData,
    strip: stationStripSchema.default(() => ({ ...DEFAULT_STATION_STRIP })),
  }),
  type: z.literal("station"),
});

const mediaStrip = mediaStripSchema.default(() => ({
  ...DEFAULT_MEDIA_STRIP,
}));

const platformNodeSchema = z.object({
  ...nodeBase,
  data: z
    .object({
      ...radioSourceData,
      searchPlatform: z.enum(TRACK_SEARCH_PROVIDERS).optional(),
      strip: mediaStrip,
    })
    .default(() => ({
      muted: false,
      radio: null,
      strip: { ...DEFAULT_MEDIA_STRIP },
      volume: 1,
    })),
  type: z.literal("platform"),
});

const fileNodeSchema = z.object({
  ...nodeBase,
  data: z.object({ ...radioSourceData, strip: mediaStrip }).default(() => ({
    muted: false,
    radio: null,
    strip: { ...DEFAULT_MEDIA_STRIP },
    volume: 1,
  })),
  type: z.literal("file"),
});

const channelSelectionSchema = z.object({
  left: z.number().int().min(0),
  right: z.number().int().min(0),
});

const deviceInNodeSchema = z.object({
  ...nodeBase,
  data: z
    .object({
      capture: z.literal("display").optional(),
      channelSelection: channelSelectionSchema.default({ left: 0, right: 1 }),
      deviceId: z.string().nullable().default(null),
      deviceLabel: z.string().default(""),
      echoCancellation: z.boolean().default(false),
      muted: z.boolean().default(false),
      sourceUrl: z.string().optional(),
      strip: inputStripSchema.default(() => ({ ...DEFAULT_INPUT_STRIP })),
      volume: unitSchema.default(1),
    })
    .default(() => ({
      channelSelection: { left: 0, right: 1 },
      deviceId: null,
      deviceLabel: "",
      echoCancellation: false,
      muted: false,
      strip: { ...DEFAULT_INPUT_STRIP },
      volume: 1,
    })),
  type: z.literal("deviceIn"),
});

const deviceOutNodeSchema = z.object({
  ...nodeBase,
  data: z
    .object({
      deviceId: z.string().nullable().default(null),
      deviceLabel: z.string().default(""),
      muted: z.boolean().default(false),
    })
    .default({ deviceId: null, deviceLabel: "", muted: false }),
  type: z.literal("deviceOut"),
});

const speakersNodeSchema = z.object({
  ...nodeBase,
  data: z.object({ muted: z.boolean().default(false) }).default({
    muted: false,
  }),
  type: z.literal("speakers"),
});

function clampedNumber({ min, max }: { min: number; max: number }) {
  return z.number().transform((value) => Math.min(max, Math.max(min, value)));
}

const filterNodeSchema = z.object({
  ...nodeBase,
  data: z.object({
    frequency: clampedNumber(FILTER_PARAM_BOUNDS.frequency).default(1000),
    Q: clampedNumber(FILTER_PARAM_BOUNDS.Q).default(1),
    type: z.enum(["lowpass", "highpass"]).default("lowpass"),
  }),
  type: z.literal("filter"),
});

const panNodeSchema = z.object({
  ...nodeBase,
  data: z.object({ pan: z.number().min(-1).max(1).default(0) }),
  type: z.literal("pan"),
});

const gainNodeSchema = z.object({
  ...nodeBase,
  data: z.object({ gainDb: z.number().max(24).default(0) }),
  type: z.literal("gain"),
});

const crossfadeNodeSchema = z.object({
  ...nodeBase,
  data: z
    .object({ position: clampedNumber({ max: 1, min: 0 }).default(0.5) })
    .default({ position: 0.5 }),
  type: z.literal("crossfade"),
});

export type EffectNode = {
  [TType in EffectNodeType]: {
    data: { effect: OpenDawEffectOfType<TType> };
    id: string;
    pinned?: boolean | undefined;
    position: z.infer<typeof positionSchema>;
    type: TType;
  };
}[EffectNodeType];

const effectNodeSchema = z
  .object({
    ...nodeBase,
    data: z.object({ effect: nodeEffectConfigSchema }),
    type: z.enum(EFFECT_NODE_TYPES),
  })
  .refine((node) => node.data.effect.type === node.type, {
    error: "Effect type must match the node type",
    path: ["data", "effect", "type"],
  })
  .refine(
    ({ data: { effect }, id }) =>
      !(
        isEffectContainer(effect) &&
        effect.chains.some((chain) => findEffectInTree(chain.effects, id))
      ),
    {
      error: "An effect inside this node has the node's id",
      path: ["data", "effect", "chains"],
    }
  )
  .transform((node): EffectNode => {
    const data = { effect: { ...node.data.effect, id: node.id } };
    // oxlint-disable-next-line typescript/consistent-type-assertions -- the first check above ties the effect's type to the node's
    return { ...node, data } as EffectNode;
  });

const mergeNodeSchema = z.object({
  ...nodeBase,
  data: z.object({}).default({}),
  type: z.literal("merge"),
});

const loopNodeSchema = z.object({
  ...nodeBase,
  data: z.object({
    feedback: z.number().min(0).max(0.95).default(0.5),
    time: z.number().min(0.003).max(2).default(0.25),
    tone: unitSchema.default(0.5),
  }),
  type: z.literal("loop"),
});

const tapeWarpNodeSchema = z.object({
  ...nodeBase,
  data: z.object({
    feedback: unitSchema.default(0.5),
    time: z.number().min(0).max(30).default(4),
  }),
  type: z.literal("tapeWarp"),
});

const looseNodeSchema = z.object({
  ...nodeBase,
  data: z.record(z.string(), z.unknown()).default({}),
  type: z.enum(LOOSE_NODE_TYPES),
});

function modulationNode<T extends ModulationNodeType>(type: T) {
  return z.object({
    ...nodeBase,
    data: z.preprocess(
      (data) => (data === undefined ? {} : data),
      MODULATION_DATA_SCHEMAS[type]
    ),
    type: z.literal(type),
  });
}

export const graphNodeSchema = z.discriminatedUnion("type", [
  stationNodeSchema,
  platformNodeSchema,
  fileNodeSchema,
  deviceInNodeSchema,
  speakersNodeSchema,
  deviceOutNodeSchema,
  filterNodeSchema,
  panNodeSchema,
  gainNodeSchema,
  crossfadeNodeSchema,
  effectNodeSchema,
  mergeNodeSchema,
  loopNodeSchema,
  tapeWarpNodeSchema,
  modulationNode("macro"),
  modulationNode("lfo"),
  modulationNode("steps"),
  modulationNode("randomiser"),
  modulationNode("follower"),
  modulationNode("envelope"),
  modulationNode("curve"),
  modulationNode("slew"),
  modulationNode("multiEnvelope"),
  modulationNode("shapedLfo"),
  modulationNode("clock"),
  modulationNode("midiIn"),
  looseNodeSchema,
]);

export const midiTransformSchema = z.object({
  curve: z.enum(["linear", "log", "exp"]),
  invert: z.boolean(),
  max: z.number(),
  min: z.number(),
}) satisfies z.ZodType<MidiTransform>;

export const graphEdgeSchema = z.object({
  color: z.string().optional(),
  depth: clampedNumber({ max: 1, min: -1 }).optional(),
  gain: z.number().min(0).max(MAX_EDGE_GAIN).default(1),
  id: z.string().min(1),
  muted: z.boolean().default(false),
  pan: z.number().min(-1).max(1).optional(),
  parameter: z.string().max(80).optional(),
  solo: z.boolean().optional(),
  source: z.string().min(1),
  sourceHandle: z.string().min(1),
  target: z.string().min(1),
  targetHandle: z.string().min(1),
  transform: midiTransformSchema.partial().optional(),
});

export const viewportSchema = z.object({
  x: z.number(),
  y: z.number(),
  zoom: z.number().positive(),
});

export const nodeGraphSchema = z
  .object({
    edges: z.array(graphEdgeSchema),
    equalPower: z.literal(true).optional(),
    moved: z.array(z.string()).optional(),
    nodes: z.array(graphNodeSchema),
    version: z.literal(NODE_GRAPH_VERSION),
    viewport: viewportSchema.default({ x: 0, y: 0, zoom: 1 }),
  })
  .superRefine((graph, context) => {
    if (graph.nodes.filter((node) => node.type === "speakers").length !== 1) {
      context.addIssue({
        code: "custom",
        message: "A patch must have exactly one Speakers",
        path: ["nodes"],
      });
    }
    const nodeIds = new Set<string>();
    for (const [index, node] of graph.nodes.entries()) {
      if (nodeIds.has(node.id)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate node id "${node.id}"`,
          path: ["nodes", index, "id"],
        });
      }
      nodeIds.add(node.id);
    }
    const edgeIds = new Set<string>();
    for (const [index, edge] of graph.edges.entries()) {
      if (edgeIds.has(edge.id)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate edge id "${edge.id}"`,
          path: ["edges", index, "id"],
        });
      }
      edgeIds.add(edge.id);
      for (const end of ["source", "target"] as const) {
        if (!nodeIds.has(edge[end])) {
          context.addIssue({
            code: "custom",
            message: `Edge "${edge.id}" points at missing node "${edge[end]}"`,
            path: ["edges", index, end],
          });
        }
      }
    }
  });

export type NodeGraph = z.infer<typeof nodeGraphSchema>;
export type NodeGraphInput = z.input<typeof nodeGraphSchema>;
export type GraphNode = NodeGraph["nodes"][number];
export type GraphEdge = NodeGraph["edges"][number];
export type RadioSourceNode = Extract<GraphNode, { type: RadioSourceNodeType }>;
export type NativeNodeType = (typeof NATIVE_NODE_TYPES)[number];
export type NativeNode = Extract<GraphNode, { type: NativeNodeType }>;
export type ModulationNode = Extract<GraphNode, { type: ModulationNodeType }>;

export function isModulationNode(
  node: GraphNode | undefined
): node is ModulationNode {
  return node !== undefined && isModulationType(node.type);
}

export function isNativeNodeType(type: NodeType): type is NativeNodeType {
  return NATIVE_NODE_TYPES.some((native) => native === type);
}

export function isNativeNode(node: GraphNode): node is NativeNode {
  return isNativeNodeType(node.type);
}

export function isEffectNode(node: GraphNode | undefined): node is EffectNode {
  return EFFECT_NODE_TYPES.some((type) => type === node?.type);
}

export function withNodeData<TNode extends GraphNode>(
  node: TNode,
  changes: Partial<TNode["data"]>
): TNode {
  return { ...node, data: { ...node.data, ...changes } };
}

export function withEffect<TNode extends EffectNode>(
  node: TNode,
  changes: Partial<TNode["data"]["effect"]>
): TNode {
  const effect = { ...node.data.effect, ...changes };
  return {
    ...node,
    data: { effect: { ...effect, id: node.id, type: node.type } },
  };
}

export function isRadioSourceNode(
  node: GraphNode | undefined
): node is RadioSourceNode {
  return RADIO_SOURCE_NODE_TYPES.some((type) => type === node?.type);
}

export type StripSourceNode =
  | RadioSourceNode
  | Extract<GraphNode, { type: "deviceIn" }>;

export function isStripSource(
  node: GraphNode | undefined
): node is StripSourceNode {
  return isRadioSourceNode(node) || node?.type === "deviceIn";
}

export function isMediaSourceType(type: NodeType): type is "platform" | "file" {
  return type === "platform" || type === "file";
}

export function stripForType(
  type: "station",
  from?: Partial<SourceStrip>
): StationStrip;
export function stripForType(
  type: "platform" | "file",
  from?: Partial<SourceStrip>
): MediaStrip;
export function stripForType(
  type: "deviceIn",
  from?: Partial<SourceStrip>
): InputStrip;
export function stripForType(
  type: RadioSourceNodeType | "deviceIn",
  from?: Partial<SourceStrip>
): SourceStrip;
export function stripForType(
  type: RadioSourceNodeType | "deviceIn",
  from: Partial<SourceStrip> = {}
): SourceStrip {
  const common: StationStrip = {
    pan: from.pan ?? DEFAULT_STATION_STRIP.pan,
    solo: from.solo ?? DEFAULT_STATION_STRIP.solo,
    trimDb: from.trimDb ?? DEFAULT_STATION_STRIP.trimDb,
  };
  if (type === "station") {
    return common;
  }
  if (type === "deviceIn") {
    return { ...DEFAULT_INPUT_STRIP, ...common };
  }
  const media = "speed" in from ? from : {};
  return { ...DEFAULT_MEDIA_STRIP, ...media, ...common };
}

export type NodeGraphMigration =
  | { status: "ok"; graph: NodeGraph }
  | { status: "read-only"; version: number; graph: NodeGraph | null }
  | { status: "invalid"; error: string };

function readVersion(raw: unknown): number | null {
  if (typeof raw !== "object" || raw === null || !("version" in raw)) {
    return null;
  }
  const { version } = raw;
  return typeof version === "number" && Number.isInteger(version)
    ? version
    : null;
}

export function getNodeGraphReadOnlyVersion(raw: unknown): number | null {
  const version = readVersion(raw);
  return version !== null && version > NODE_GRAPH_VERSION ? version : null;
}

const STRIP_SOURCE_TYPES = [...RADIO_SOURCE_NODE_TYPES, "deviceIn"] as const;

function upgradeV1(raw: object): object {
  const nodes: unknown = Reflect.get(raw, "nodes");
  return {
    ...raw,
    nodes: Array.isArray(nodes)
      ? nodes.map((node: unknown) => {
          if (typeof node !== "object" || node === null) {
            return node;
          }
          const stored: unknown = Reflect.get(node, "type");
          const type = STRIP_SOURCE_TYPES.find((source) => source === stored);
          const data: unknown = Reflect.get(node, "data");
          if (
            !type ||
            typeof data !== "object" ||
            data === null ||
            "strip" in data
          ) {
            return node;
          }
          return { ...node, data: { ...data, strip: stripForType(type) } };
        })
      : nodes,
    version: 2,
  };
}

const UPGRADES: Record<number, (raw: object) => object> = {
  1: upgradeV1,
};

export function migrateNodeGraph(raw: unknown): NodeGraphMigration {
  const version = readVersion(raw);
  if (
    typeof raw !== "object" ||
    raw === null ||
    version === null ||
    version < 1
  ) {
    return { error: "Patch has no valid version", status: "invalid" };
  }
  if (version > NODE_GRAPH_VERSION) {
    const view = nodeGraphSchema.safeParse({
      ...raw,
      version: NODE_GRAPH_VERSION,
    });
    return {
      graph: view.success ? view.data : null,
      status: "read-only",
      version,
    };
  }
  let upgraded = raw;
  for (let step = version; step < NODE_GRAPH_VERSION; step += 1) {
    upgraded = UPGRADES[step]?.(upgraded) ?? upgraded;
  }
  const nodes: unknown = Reflect.get(upgraded, "nodes");
  if (Array.isArray(nodes)) {
    upgraded = {
      ...upgraded,
      nodes: nodes.map((node: unknown) => {
        if (!node || typeof node !== "object") {
          return node;
        }
        const type: unknown = Reflect.get(node, "type");
        return typeof type === "string" && isModulationType(type)
          ? {
              ...node,
              data: normalizeModulationData(type, Reflect.get(node, "data")),
            }
          : node;
      }),
    };
  }
  const parsed = nodeGraphSchema.safeParse(convertRetiredNodes(upgraded));
  if (!parsed.success) {
    return { error: z.prettifyError(parsed.error), status: "invalid" };
  }
  return { graph: parsed.data, status: "ok" };
}
