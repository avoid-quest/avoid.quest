/**
 * Node Graph Schema
 *
 * The versioned document Node mode persists: nodes, cables and the viewport.
 * `migrateNodeGraph` is the only way in from storage, backups or share links,
 * so an unknown future version is surfaced read-only instead of overwritten.
 *
 * v2 gave every source a channel strip (`data.strip`): trim, pan and solo,
 * plus speed, key lock, loop and cue on a Track or File, and Monitor on an
 * Audio input. v1 documents upgrade to it with default strips.
 *
 * v3 calls openDAW's effects by openDAW's names. A patch is saved as v2 while
 * that can say all of it (`withOldEffects`); a release from before v3 shows any
 * other and doesn't write over it.
 */

import {
  findEffectInTree,
  isEffectContainer,
} from "@avoid.quest/media/opendaw";
import type { OpenDawEffectOfType } from "@avoid.quest/media/opendaw";
import { z } from "zod";

import { nodeEffectConfigSchema } from "@/lib/audio/effects/effect-config-schema";
import { convertRetiredNodes } from "@/lib/audio/effects/retired-effects";
import { EFFECT_TYPES } from "@/lib/audio/effects/types";
import type { EffectConfig } from "@/lib/audio/effects/types";
import type { MidiTransform } from "@/lib/midi/types";

import {
  isModulationType,
  MODULATION_DATA_SCHEMAS,
  MODULATION_NODE_TYPES,
  normalizeModulationData,
} from "./modulation-schema";
import type { ModulationNodeType } from "./modulation-schema";

export const NODE_GRAPH_VERSION = 3;

/**
 * The loudest a cable may be, matching the Branch gain slider in container
 * params, so an imported or shared patch cannot blast the speakers.
 */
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

/**
 * The Source family that plays a `Radio`: a live Station, a platform Track
 * ("platform") and a File. They share their data, their frame and their
 * lane; the radio's kind decides which one holds it (`sources.ts`).
 */
export const RADIO_SOURCE_NODE_TYPES = ["station", "platform", "file"] as const;

export type RadioSourceNodeType = (typeof RADIO_SOURCE_NODE_TYPES)[number];

/** Media-platform shortcuts offered in the node palette. */
export const TRACK_SEARCH_PLATFORMS = [
  "youtube",
  "soundcloud",
  "bandcamp",
  "mixcloud",
  "radio-shows",
] as const;

/** Every provider an empty Track can retain as its search filter. */
export const TRACK_SEARCH_PROVIDERS = [
  ...TRACK_SEARCH_PLATFORMS,
  "radio-browser",
  "radiogarden",
  "local",
] as const;

export type TrackSearchPlatform = (typeof TRACK_SEARCH_PROVIDERS)[number];

/** Modules without an effects engine: a few plain values each. */
export const NATIVE_NODE_TYPES = [
  "filter",
  "pan",
  "gain",
  "crossfade",
] as const;

/** FX nodes reuse the effect type ids, containers (Split…) included. */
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

/** Node types whose data is typed today; the rest stay loose until they ship. */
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

/**
 * A radio snapshot, so a patch still opens when the saved station is gone.
 * Extra radio fields (logo, metadata config…) pass through untouched.
 */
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

/** A strip's trim, in dB, before the lane's cables. */
export const STRIP_TRIM_DB = { max: 12, min: -24 } as const;

/** Playback rate that a source can have. */
export const STRIP_SPEED = { max: 2, min: 0.5 } as const;

/**
 * What every source's channel strip holds. The fader and mute stay the
 * source's own `volume` and `muted`; trim, pan and solo act on the lane.
 */
const stripCommon = {
  /** Added to a Pan node's pan on the lane, clamped. */
  pan: z.number().min(-1).max(1).default(0),
  /** Any soloed source silences the lanes of every unsoloed one. */
  solo: z.boolean().default(false),
  trimDb: z.number().min(STRIP_TRIM_DB.min).max(STRIP_TRIM_DB.max).default(0),
};

/** A Station's strip: live radio has no transport to set. */
const stationStripSchema = z.object(stripCommon);

/** A Track's or File's strip: seekable media adds its transport. */
const mediaStripSchema = z.object({
  ...stripCommon,
  /** Seconds into the track Cue jumps to, once set. */
  cue: z.number().min(0).nullable().default(null),
  /** Plays the lane pre-fader on the headphone cue output. */
  cueListen: z.boolean().default(false),
  /** Keeps the pitch while the speed changes (`preservesPitch`). */
  keyLock: z.boolean().default(true),
  /** Repeats the whole track at its end instead of moving on. */
  loop: z.boolean().default(false),
  speed: z.number().min(STRIP_SPEED.min).max(STRIP_SPEED.max).default(1),
});

/** An Audio input's strip. */
const inputStripSchema = z.object({
  ...stripCommon,
  /**
   * Go live, as last set. Never restored: a mic opens only from a gesture,
   * so a loaded patch starts with it off.
   */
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

/** What every radio source holds: its radio snapshot, fader and mute. */
const radioSourceData = {
  muted: z.boolean().default(false),
  /** `null` is the empty slot, whose body is its search or file form. */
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
      /** The saved search provider; unset searches all sources. */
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

/** A device's 0-based input channels feeding left and right. */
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
      /** `null` until a device is picked; an empty input has no lane. */
      deviceId: z.string().nullable().default(null),
      /** The label when picked, so the node still reads when unplugged. */
      deviceLabel: z.string().default(""),
      /** Off by default, like DJ's inputs; on is the feedback guard. */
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
      /** `null` until a device is picked; its cables stay silent till then. */
      deviceId: z.string().nullable().default(null),
      deviceLabel: z.string().default(""),
      muted: z.boolean().default(false),
    })
    .default({ deviceId: null, deviceLabel: "", muted: false }),
  type: z.literal("deviceOut"),
});

const speakersNodeSchema = z.object({
  ...nodeBase,
  // Master volume stays the session's masterVolume.
  data: z.object({ muted: z.boolean().default(false) }).default({
    muted: false,
  }),
  type: z.literal("speakers"),
});

/**
 * A number pulled into `[min, max]` rather than refused. `z.number()`
 * still refuses NaN and the infinities, which have no place to clamp to.
 */
function clampedNumber({ min, max }: { min: number; max: number }) {
  return z.number().transform((value) => Math.min(max, Math.max(min, value)));
}

const filterNodeSchema = z.object({
  ...nodeBase,
  // An imported or shared patch can't scream: Q is resonance in dB here.
  // Clamped to what the old Filter allowed (Q up to 30), so a migrated
  // patch still opens rather than going invalid.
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
  /** 0 is all A, 1 all B. */
  data: z
    .object({ position: clampedNumber({ max: 1, min: 0 }).default(0.5) })
    .default({ position: 0.5 }),
  type: z.literal("crossfade"),
});

/** Its type is its effect's, so to know the one is to know the other. */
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
  // The effect takes the node's id below, after its own check for ids used
  // twice, so an effect inside it must not have that id already.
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
    // The node id is the EffectConfig id, so openDAW can update in place.
    const data = { effect: { ...node.data.effect, id: node.id } };
    // oxlint-disable-next-line typescript/consistent-type-assertions -- the first check above ties the effect's type to the node's
    return { ...node, data } as EffectNode;
  });

const mergeNodeSchema = z.object({
  ...nodeBase,
  // Per-input gain and mute ride on the cables.
  data: z.object({}).default({}),
  type: z.literal("merge"),
});

const loopNodeSchema = z.object({
  ...nodeBase,
  data: z.object({
    feedback: z.number().min(0).max(0.95).default(0.5),
    /**
     * Seconds. Web Audio stretches a delay inside a cycle to one 128-frame
     * render quantum, so the compiler clamps to 128 / sampleRate as well.
     */
    time: z.number().min(0.003).max(2).default(0.25),
    tone: unitSchema.default(0.5),
  }),
  type: z.literal("loop"),
});

const tapeWarpNodeSchema = z.object({
  ...nodeBase,
  data: z.object({
    feedback: unitSchema.default(0.5),
    /** Seconds. */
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
  /** User cable colour override. */
  color: z.string().optional(),
  /** Modulation depth on control cables. */
  // Older v2 patches allowed any finite depth; keep them readable at a safe level.
  depth: clampedNumber({ max: 1, min: -1 }).optional(),
  /** Linear, capped like a container branch gain (+12 dB). */
  gain: z.number().min(0).max(MAX_EDGE_GAIN).default(1),
  id: z.string().min(1),
  muted: z.boolean().default(false),
  /** A branch cable's pan, added to its chain's (Split, Stereo or Band Split). */
  pan: z.number().min(-1).max(1).optional(),
  /** Numeric parameter selected on a modulation cable. */
  parameter: z.string().max(80).optional(),
  /** A branch cable's solo: its chain plays and unsoloed siblings go quiet. */
  solo: z.boolean().optional(),
  source: z.string().min(1),
  sourceHandle: z.string().min(1),
  target: z.string().min(1),
  targetHandle: z.string().min(1),
  /** Macro and MIDI cables. */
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
    /** From before Radio's own engine balanced branches, until `openNodeGraph` settles them. */
    equalPower: z.literal(true).optional(),
    /** FX converted from Radio's own engine, until `openNodeGraph` settles them. */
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

/** `node` with `changes` in its data. */
export function withNodeData<TNode extends GraphNode>(
  node: TNode,
  changes: Partial<TNode["data"]>
): TNode {
  return { ...node, data: { ...node.data, ...changes } };
}

/** `node` with `changes` in its effect, whose id and type stay the node's. */
export function withEffect<TNode extends EffectNode>(
  node: TNode,
  changes: Partial<EffectConfig>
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

/** A node with a channel strip: a Station, Track, File or Audio input. */
export type StripSourceNode =
  | RadioSourceNode
  | Extract<GraphNode, { type: "deviceIn" }>;

export function isStripSource(
  node: GraphNode | undefined
): node is StripSourceNode {
  return isRadioSourceNode(node) || node?.type === "deviceIn";
}

/** Whether a source type plays seekable media: a Track or a File. */
export function isMediaSourceType(type: NodeType): type is "platform" | "file" {
  return type === "platform" || type === "file";
}

/**
 * The strip a source of `type` holds, from any strip: what they share
 * (trim, pan, solo) carries over, a Track's or File's transport only
 * between those two, and the rest takes its default. A Track turned into
 * a Station keeps its level and place in the mix.
 */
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
  /**
   * Written by a newer app. `graph` is a best-effort view for display when
   * the document still reads as the current shape; never write it back.
   */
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

/** A newer document must remain untouched, even if its shape is unknown. */
export function getNodeGraphReadOnlyVersion(raw: unknown): number | null {
  const version = readVersion(raw);
  return version !== null && version > NODE_GRAPH_VERSION ? version : null;
}

const STRIP_SOURCE_TYPES = [...RADIO_SOURCE_NODE_TYPES, "deviceIn"] as const;

/**
 * v1 → v2: every source gets its default channel strip. Read leniently,
 * since a v1 document is only parsed after the upgrade: anything that is
 * not a source node, or has no data object yet, passes through for the
 * schema to fill or refuse.
 */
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

/** Upgrade steps by the version they start from. From 2 on, it is `convertRetiredNodes`. */
const UPGRADES: Record<number, (raw: object) => object> = {
  1: upgradeV1,
};

/** Upgrades a stored graph to the current version and parses it. */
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
