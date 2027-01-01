import { describeEffect } from "@avoid.quest/media/opendaw";
import type { OpenDawEffectOfType } from "@avoid.quest/media/opendaw";

import { newEffect } from "@/lib/audio/effects/new-effect";
import type { EffectType } from "@/lib/audio/effects/types";

import { EFFECT_NODE_TYPES } from "./schema";
import type { EffectNodeType, NodeType } from "./schema";

export type PortKind = "audio" | "sidechain" | "control" | "midi";
export type PortDirection = "in" | "out";

export const SHIP_LEVELS = ["v1", "v2", "later"] as const;
export type ShipLevel = (typeof SHIP_LEVELS)[number];

export type NodeCategory = "source" | "fx" | "routing" | "control" | "output";

export type NodePort = {
  id: string;
  kind: PortKind;
  direction: PortDirection;
  max: number;
  label: string;
  ship?: ShipLevel;
};

export type NodeDefinition = {
  type: NodeType;
  name: string;
  category: NodeCategory;
  ports: readonly NodePort[];
  ship: ShipLevel;
  effectType?: EffectType;
  native?: "filter" | "pan" | "gain";
  source?: true;
};

const UNLIMITED = Number.POSITIVE_INFINITY;
const SPLIT_BRANCH_ID = /^branch-[1-9]\d*$/u;

function audioIn(id = "main", label = "In", max = UNLIMITED): NodePort {
  return { direction: "in", id, kind: "audio", label, max };
}

function audioOut(id = "main", label = "Out"): NodePort {
  return { direction: "out", id, kind: "audio", label, max: UNLIMITED };
}

function controlIn(id: string, label: string, ship?: ShipLevel): NodePort {
  return {
    direction: "in",
    id,
    kind: "control",
    label,
    max: ship === "v2" ? 1 : UNLIMITED,
    ship,
  };
}

function controlOut(id = "main", label = "Out", ship?: ShipLevel): NodePort {
  return {
    direction: "out",
    id,
    kind: "control",
    label,
    max: UNLIMITED,
    ship,
  };
}

const keyIn: NodePort = {
  direction: "in",
  id: "key",
  kind: "sidechain",
  label: "Key",
  max: UNLIMITED,
};

function numberedOuts(prefix: string, label: string, count = 4): NodePort[] {
  return Array.from({ length: count }, (_, index) => index + 1).map((index) =>
    audioOut(`${prefix}-${index}`, `${label} ${index}`)
  );
}

const CONTAINER_NAMES: Partial<Record<EffectType, string>> = {
  AudioEffectComposite: "Split",
  FrequencySplit: "Band Split",
  MidSideComposite: "Mid/Side Split",
  StereoComposite: "Stereo Split",
};

function containerOuts(type: EffectType): NodePort[] {
  switch (type) {
    case "AudioEffectComposite": {
      return numberedOuts("branch", "Branch", 2);
    }
    case "StereoComposite": {
      return [audioOut("left", "Left"), audioOut("right", "Right")];
    }
    case "MidSideComposite": {
      return [audioOut("mid", "Mid"), audioOut("side", "Side")];
    }
    case "FrequencySplit": {
      return numberedOuts("band", "Band");
    }
    default: {
      return [audioOut()];
    }
  }
}

function effectDefinition(type: EffectNodeType): NodeDefinition {
  const container = CONTAINER_NAMES[type];
  const { name, sidechain } = describeEffect(type);
  return {
    category: container ? "routing" : "fx",
    effectType: type,
    name: container ?? name,
    ports: [
      audioIn(),
      ...(sidechain ? [keyIn] : []),
      controlIn("parameter", "Parameter"),
      ...containerOuts(type),
    ],
    ship: type === "Werkstatt" ? "later" : "v1",
    type,
  };
}

type NonEffectNodeType = Exclude<NodeType, EffectNodeType>;

const OTHER_DEFINITIONS: Record<
  NonEffectNodeType,
  Omit<NodeDefinition, "type">
> = {
  clock: {
    category: "control",
    name: "Clock",
    ports: [controlOut()],
    ship: "v1",
  },
  crossfade: {
    category: "routing",
    name: "Crossfade",
    ports: [
      audioIn("a", "A"),
      audioIn("b", "B"),
      controlIn("parameter", "Parameter"),
      audioOut(),
    ],
    ship: "v1",
  },
  curve: {
    category: "control",
    name: "Curve",
    ports: [controlIn("gate", "Trigger"), controlOut()],
    ship: "v1",
  },
  deviceIn: {
    category: "source",
    name: "Audio input",
    ports: [controlIn("parameter", "Parameter"), audioOut()],
    ship: "v1",
    source: true,
  },
  deviceOut: {
    category: "output",
    name: "Output device",
    ports: [audioIn("main", "In", UNLIMITED)],
    ship: "v1",
  },
  dial: {
    category: "routing",
    name: "Dial",
    ports: [audioIn("main", "In", 8), controlIn("tune", "Tune"), audioOut()],
    ship: "v2",
  },
  envelope: {
    category: "control",
    name: "ADSR",
    ports: [controlIn("gate", "Gate"), controlOut()],
    ship: "v1",
  },
  file: {
    category: "source",
    name: "File",
    ports: [controlIn("parameter", "Parameter"), audioOut()],
    ship: "v1",
    source: true,
  },
  filter: {
    category: "fx",
    name: "Filter",
    native: "filter",
    ports: [
      audioIn(),
      controlIn("parameter", "Parameter"),
      controlIn("cutoff", "Cutoff", "v2"),
      audioOut(),
    ],
    ship: "v1",
  },
  follower: {
    category: "control",
    name: "Follower",
    ports: [audioIn(), controlOut()],
    ship: "v1",
  },
  gain: {
    category: "fx",
    name: "Gain",
    native: "gain",
    ports: [
      audioIn(),
      controlIn("parameter", "Parameter"),
      controlIn("gain", "Gain", "v2"),
      audioOut(),
    ],
    ship: "v1",
  },
  headphones: {
    category: "output",
    name: "Headphones",
    ports: [audioIn()],
    ship: "v2",
  },
  lfo: {
    category: "control",
    name: "LFO",
    ports: [
      controlIn("gate", "Reset"),
      controlIn("rate", "Rate", "v2"),
      controlOut(),
    ],
    ship: "v1",
  },
  loop: {
    category: "routing",
    name: "Loop",
    ports: [audioIn(), audioIn("return", "Return"), audioOut()],
    ship: "v2",
  },
  macro: {
    category: "control",
    name: "Macro",
    ports: [
      {
        direction: "in",
        id: "main",
        kind: "midi",
        label: "MIDI",
        max: 1,
        ship: "v2",
      },
      controlOut(),
    ],
    ship: "v1",
  },
  merge: {
    category: "routing",
    name: "Merge",
    ports: [audioIn(), audioOut()],
    ship: "v1",
  },
  midiIn: {
    category: "control",
    name: "MIDI in",
    ports: [
      controlOut(),
      {
        direction: "out",
        id: "cc",
        kind: "midi",
        label: "CC",
        max: UNLIMITED,
        ship: "v2",
      },
    ],
    ship: "v1",
  },
  multiEnvelope: {
    category: "control",
    name: "Multi-stage envelope",
    ports: [controlIn("gate", "Gate"), controlOut()],
    ship: "v1",
  },
  muteSolo: {
    category: "routing",
    name: "Mute / Solo",
    ports: [audioIn(), audioOut()],
    ship: "v2",
  },
  pan: {
    category: "fx",
    name: "Pan",
    native: "pan",
    ports: [
      audioIn(),
      controlIn("parameter", "Parameter"),
      controlIn("pan", "Pan", "v2"),
      audioOut(),
    ],
    ship: "v1",
  },
  platform: {
    category: "source",
    name: "Track",
    ports: [controlIn("parameter", "Parameter"), audioOut()],
    ship: "v1",
    source: true,
  },
  randomiser: {
    category: "control",
    name: "Randomiser",
    ports: [
      controlIn("gate", "Reset"),
      controlIn("trigger", "Trigger", "v2"),
      controlOut(),
    ],
    ship: "v1",
  },
  recorder: {
    category: "output",
    name: "Recorder",
    ports: [audioIn()],
    ship: "v2",
  },
  return: {
    category: "routing",
    name: "Return",
    ports: [audioIn("main", "In", UNLIMITED), audioOut()],
    ship: "v2",
  },
  scope: {
    category: "output",
    name: "Scope",
    ports: [audioIn()],
    ship: "v2",
  },
  send: {
    category: "routing",
    name: "Send",
    ports: [audioIn(), audioOut("main", "To return")],
    ship: "v2",
  },
  shapedLfo: {
    category: "control",
    name: "Shaped LFO",
    ports: [controlIn("gate", "Reset"), controlOut()],
    ship: "v1",
  },
  slew: {
    category: "control",
    name: "Slew",
    ports: [controlIn("main", "Control"), controlOut()],
    ship: "v1",
  },
  speakers: {
    category: "output",
    name: "Speakers",
    ports: [audioIn("main", "In", UNLIMITED)],
    ship: "v1",
  },
  static: {
    category: "source",
    name: "Static",
    ports: [controlIn("level", "Level"), audioOut()],
    ship: "v2",
    source: true,
  },
  station: {
    category: "source",
    name: "Station",
    ports: [
      controlIn("parameter", "Parameter"),
      controlIn("volume", "Volume", "v2"),
      controlIn("pan", "Pan", "v2"),
      controlIn("station", "Station", "v2"),
      audioOut(),
      controlOut("songChange", "Song change", "v2"),
      controlOut("titleHash", "Title hash", "v2"),
    ],
    ship: "v1",
    source: true,
  },
  steps: {
    category: "control",
    name: "Steps",
    ports: [controlIn("gate", "Reset"), controlOut()],
    ship: "v1",
  },
  sundial: {
    category: "control",
    name: "Sundial",
    ports: [
      controlOut("dayPhase", "Day phase"),
      controlOut("atTime", "At time"),
    ],
    ship: "v2",
  },
  tapeWarp: {
    category: "routing",
    name: "Tape Warp",
    ports: [
      audioIn(),
      controlIn("time", "Time"),
      controlIn("freeze", "Freeze"),
      audioOut(),
    ],
    ship: "v2",
  },
  titleTrigger: {
    category: "control",
    name: "Title trigger",
    ports: [controlIn("main", "In"), controlOut()],
    ship: "v2",
  },
};

// oxlint-disable-next-line typescript/consistent-type-assertions -- a type is either an effect's or in the list above, whose own type asks for all others
export const NODE_DEFINITIONS = {
  ...Object.fromEntries(
    Object.entries(OTHER_DEFINITIONS).map(([type, definition]) => [
      type,
      { ...definition, type },
    ])
  ),
  ...Object.fromEntries(
    EFFECT_NODE_TYPES.map((type) => [type, effectDefinition(type)])
  ),
} as Readonly<Record<NodeType, NodeDefinition>>;

export function getNodeDefinition(type: NodeType): NodeDefinition {
  return NODE_DEFINITIONS[type];
}

export function isShipped(ship: ShipLevel, release: ShipLevel): boolean {
  return SHIP_LEVELS.indexOf(ship) <= SHIP_LEVELS.indexOf(release);
}

export function portHandleId(port: NodePort): string {
  return `${port.direction}:${port.kind}:${port.id}`;
}

export function findPort(
  type: NodeType,
  direction: PortDirection,
  kind: PortKind,
  id: string
): NodePort | undefined {
  if (
    type === "AudioEffectComposite" &&
    direction === "out" &&
    kind === "audio" &&
    SPLIT_BRANCH_ID.test(id) &&
    Number.isSafeInteger(Number(id.slice("branch-".length)))
  ) {
    return audioOut(id, `Branch ${id.slice("branch-".length)}`);
  }
  return NODE_DEFINITIONS[type].ports.find(
    (port) =>
      port.direction === direction && port.kind === kind && port.id === id
  );
}

export function isEffectNodeType(type: NodeType): type is EffectNodeType {
  return NODE_DEFINITIONS[type].effectType !== undefined;
}

export function createNodeEffectConfig<TType extends EffectNodeType>(
  type: TType,
  nodeId: string
): OpenDawEffectOfType<TType> {
  return newEffect(type, nodeId);
}
