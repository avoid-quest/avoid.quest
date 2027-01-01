import type { Radio } from "@/lib/audio/playback/types";

import { createNodeEffectConfig } from "./catalogue";
import { NODE_GRAPH_VERSION, stripForType } from "./schema";
import type { GraphEdge, GraphNode, NodeGraph } from "./schema";

export const NODE_TEMPLATE_IDS = [
  "starter",
  "start-from-multiple",
  "duck",
  "blank",
] as const;
export type NodeTemplateId = (typeof NODE_TEMPLATE_IDS)[number];

export const SPEAKERS_NODE_ID = "speakers";

const STATION_WIDTH = 240;
const COLUMN_WIDTH = STATION_WIDTH + 40;
export const STATION_ROW_HEIGHT = 190;
const SINGLE_COLUMN_MAX = 8;
const SPEAKERS_GAP = 200;

export const AUDIO_OUT_HANDLE = "out:audio:main";
export const AUDIO_IN_HANDLE = "in:audio:main";
export const KEY_IN_HANDLE = "in:sidechain:key";

export type NodeTemplateLevels = { volume: number; muted: boolean };

export type NodeTemplateSources = {
  saved?: readonly Radio[];
  session?: readonly Radio[];
  levels?: (radio: Radio) => NodeTemplateLevels | undefined;
  masterVolume?: number;
};

type StationNode = Extract<GraphNode, { type: "station" }>;

function orderedStations({
  saved = [],
  session = [],
}: NodeTemplateSources): Radio[] {
  const enabled = saved
    .filter((radio) => radio.enabled)
    .toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return [
    ...enabled,
    ...session.filter(
      (radio) =>
        radio.id === undefined ||
        !enabled.some((station) => station.id === radio.id)
    ),
  ];
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/gu, "-")
      .replaceAll(/^-|-$/gu, "") || "station"
  );
}

function claimId(base: string, taken: Set<string>): string {
  let id = base;
  for (let suffix = 2; taken.has(id); suffix += 1) {
    id = `${base}-${suffix}`;
  }
  taken.add(id);
  return id;
}

export function stationNodeId(radio: Radio, taken: Set<string>): string {
  return claimId(
    `src-${radio.id === undefined ? slug(radio.name) : String(radio.id)}`,
    taken
  );
}

function speakersNode(position: { x: number; y: number }): GraphNode {
  return {
    data: { muted: false },
    id: SPEAKERS_NODE_ID,
    position,
    type: "speakers",
  };
}

export const STARTER_STATION_ID = "src-station";

function starter(): NodeGraph {
  return {
    edges: [
      {
        gain: 1,
        id: `${STARTER_STATION_ID}->${SPEAKERS_NODE_ID}`,
        muted: false,
        source: STARTER_STATION_ID,
        sourceHandle: AUDIO_OUT_HANDLE,
        target: SPEAKERS_NODE_ID,
        targetHandle: AUDIO_IN_HANDLE,
      },
    ],
    nodes: [
      {
        data: {
          muted: false,
          radio: null,
          strip: stripForType("platform"),
          volume: 1,
        },
        id: STARTER_STATION_ID,
        position: { x: 0, y: 0 },
        type: "platform",
      },
      speakersNode({ x: 336 + 120, y: 0 }),
    ],
    version: NODE_GRAPH_VERSION,
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

export type StationSeed = { radio: Radio } & Partial<NodeTemplateLevels>;

export function buildStationPatch(seeds: readonly StationSeed[]): NodeGraph {
  const columns = seeds.length > SINGLE_COLUMN_MAX ? 2 : 1;
  const rows = Math.max(1, Math.ceil(seeds.length / columns));
  const taken = new Set([SPEAKERS_NODE_ID]);
  const stations = seeds.map(
    ({ muted = false, radio, volume = 1 }, index): StationNode => ({
      data: { muted, radio, strip: stripForType("station"), volume },
      id: stationNodeId(radio, taken),
      position: {
        x: Math.floor(index / rows) * COLUMN_WIDTH,
        y: (index % rows) * STATION_ROW_HEIGHT,
      },
      type: "station",
    })
  );
  const edges = stations.map((station): GraphEdge => ({
    gain: 1,
    id: `${station.id}->${SPEAKERS_NODE_ID}`,
    muted: false,
    source: station.id,
    sourceHandle: AUDIO_OUT_HANDLE,
    target: SPEAKERS_NODE_ID,
    targetHandle: AUDIO_IN_HANDLE,
  }));
  return {
    edges,
    nodes: [
      ...stations,
      speakersNode({
        x: columns * COLUMN_WIDTH + SPEAKERS_GAP,
        y: ((rows - 1) * STATION_ROW_HEIGHT) / 2,
      }),
    ],
    version: NODE_GRAPH_VERSION,
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

function startFromMultiple(sources: NodeTemplateSources): NodeGraph {
  return buildStationPatch(
    orderedStations(sources).map((radio) => ({
      radio,
      ...sources.levels?.(radio),
    }))
  );
}

export const DUCK_NODE_ID = "duck";

const TALK_STATION = /\b(?:talk|news|speech|spoken|radio 4|world service)\b/iu;

const DUCK_PARAMS = {
  attack: 5,
  autoMakeup: false,
  automakeup: false,
  makeup: 0,
  ratio: 6,
  release: 400,
  threshold: -30,
};

const DUCK_FX_X = STATION_WIDTH + 120;
const DUCK_SPEAKERS_X = DUCK_FX_X + 224 + 120;

const cable = (
  source: string,
  target: string,
  targetHandle = AUDIO_IN_HANDLE
): GraphEdge => ({
  gain: 1,
  id: `${source}->${target}`,
  muted: false,
  source,
  sourceHandle: AUDIO_OUT_HANDLE,
  target,
  targetHandle,
});

function duck(sources: NodeTemplateSources): NodeGraph {
  const stations = orderedStations(sources);
  const talkRadio =
    stations.find((radio) => radio.name.toLowerCase() === "radio blackout") ??
    stations.find((radio) => TALK_STATION.test(radio.name)) ??
    stations[1];
  const musicRadio = stations.find((radio) => radio !== talkRadio);
  const taken = new Set([SPEAKERS_NODE_ID, DUCK_NODE_ID]);
  const station = (
    radio: Radio | undefined,
    role: string,
    y: number
  ): StationNode => ({
    data: {
      muted: false,
      radio: radio ?? null,
      strip: stripForType("station"),
      volume: 1,
      ...(radio ? sources.levels?.(radio) : undefined),
    },
    id: radio ? stationNodeId(radio, taken) : claimId(`src-${role}`, taken),
    position: { x: 0, y },
    type: "station",
  });
  const music = station(musicRadio, "music", 0);
  const talk = station(talkRadio, "talk", STATION_ROW_HEIGHT);
  return {
    edges: [
      cable(music.id, DUCK_NODE_ID),
      cable(DUCK_NODE_ID, SPEAKERS_NODE_ID),
      cable(talk.id, SPEAKERS_NODE_ID),
      cable(talk.id, DUCK_NODE_ID, KEY_IN_HANDLE),
    ],
    nodes: [
      music,
      talk,
      {
        data: {
          effect: {
            ...createNodeEffectConfig("Compressor", DUCK_NODE_ID),
            ...DUCK_PARAMS,
            enabled: true,
          },
        },
        id: DUCK_NODE_ID,
        position: { x: DUCK_FX_X, y: 0 },
        type: "Compressor",
      },
      speakersNode({ x: DUCK_SPEAKERS_X, y: STATION_ROW_HEIGHT / 2 }),
    ],
    version: NODE_GRAPH_VERSION,
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

export function buildNodeGraphFromTemplate(
  template: NodeTemplateId,
  sources: NodeTemplateSources = {}
): NodeGraph {
  switch (template) {
    case "starter": {
      return starter();
    }
    case "start-from-multiple": {
      return startFromMultiple(sources);
    }
    case "duck": {
      return duck(sources);
    }
    case "blank": {
      return {
        edges: [],
        nodes: [speakersNode({ x: COLUMN_WIDTH + SPEAKERS_GAP, y: 0 })],
        version: NODE_GRAPH_VERSION,
        viewport: { x: 0, y: 0, zoom: 1 },
      };
    }
    default: {
      const exhaustive: never = template;
      return exhaustive;
    }
  }
}
