import {
  DEFAULT_EFFECT_TEMPO,
  normalizeEffectTree,
  normalizeTempoBpm,
} from "@avoid.quest/media/opendaw";
import { z } from "zod";

import { effectConfigSchema } from "@/lib/audio/effects/effect-config-schema";
import type { Radio } from "@/lib/audio/playback/types";
import { radioMetadataConfigSchema } from "@/lib/metadata/schema";
import { nodeGraphSchema } from "@/lib/node-graph/schema";

import { platformMetadataSchema } from "./schemas";
import { convertStoredSession } from "./stored-retired-effects";

export const PLAYBACK_SESSIONS_STORAGE_KEY = "radio-app-playback-sessions";

export const PLAYBACK_SESSION_IDS = ["single", "node", "dj"] as const;
export type PlaybackSessionId = (typeof PLAYBACK_SESSION_IDS)[number];

const radioSchema = z
  .object({
    countryTitle: z.string().optional(),
    description: z.string().optional(),
    enabled: z.boolean().optional(),
    id: z.union([z.string(), z.number()]).optional(),
    isSystem: z.boolean().optional(),
    logoUrl: z.string().optional(),
    metadataConfig: radioMetadataConfigSchema.optional(),
    name: z.string(),
    order: z.number().optional(),
    placeTitle: z.string().optional(),
    platformMetadata: platformMetadataSchema,
    streamFormat: z.enum(["hls", "progressive"]).optional(),
    streamUrl: z.string(),
    websiteUrl: z.string().optional(),
  })
  .nullable();

const filterConfigSchema = z.object({
  enabled: z.boolean(),
  frequency: z.number(),
  gain: z.number(),
  Q: z.number(),
  type: z.enum([
    "lowpass",
    "highpass",
    "bandpass",
    "lowshelf",
    "highshelf",
    "peaking",
    "notch",
    "allpass",
  ]),
});

const playbackChannelRoleSchema = z.enum([
  "single-primary",
  "single-secondary",
  "deck-a",
  "deck-b",
  "node",
]);

export const playbackChannelSchema = z.object({
  autoplay: z.boolean().default(true),
  channelFilter: z.number(),
  cueEnabled: z.boolean().default(false),
  effects: z.array(effectConfigSchema),
  effectsDryWet: z.number(),
  filter: filterConfigSchema,
  id: z.string(),
  muted: z.boolean(),
  order: z.number().default(0),
  pan: z.number(),
  /** The second a song was at. */
  position: z.number().nonnegative().optional(),
  radio: radioSchema,
  repeat: z.boolean().default(false),
  role: playbackChannelRoleSchema,
  speed: z.number(),
  volume: z.number(),
});

export const playbackSessionSchema = z
  .object({
    activeChannelId: z.string().nullable().default(null),
    channels: z.array(playbackChannelSchema),
    crossfadePosition: z.number().default(0.5),
    graph: nodeGraphSchema.optional(),
    headphoneVolume: z.number().default(1),
    id: z.enum(PLAYBACK_SESSION_IDS),
    masterVolume: z.number().default(1),
    /** When it was made, as by a Reset: what a tab kept of the one before is void. */
    startedAt: z.number().optional(),
    tempo: z.number().positive().default(DEFAULT_EFFECT_TEMPO),
  })
  .transform((session) => ({
    ...session,
    channels: session.channels.map((channel) => ({
      ...channel,
      effects: normalizeEffectTree(channel.effects),
    })),
    tempo: normalizeTempoBpm(session.tempo),
  }));

export type PlaybackChannelRecord = z.infer<typeof playbackChannelSchema>;
export type PlaybackSessionRecord = z.infer<typeof playbackSessionSchema>;

export function parsePlaybackSessionRecord(
  value: unknown
): PlaybackSessionRecord {
  return playbackSessionSchema.parse(convertStoredSession(value));
}

const DEFAULT_FILTER: PlaybackChannelRecord["filter"] = {
  enabled: false,
  frequency: 1000,
  gain: 0,
  Q: 1,
  type: "lowpass",
};

export function createDefaultChannel(
  id: string,
  role: PlaybackChannelRecord["role"],
  order = 0
): PlaybackChannelRecord {
  return {
    autoplay: true,
    channelFilter: 0,
    cueEnabled: false,
    effects: [],
    effectsDryWet: 1,
    filter: { ...DEFAULT_FILTER },
    id,
    muted: false,
    order,
    pan: 0,
    radio: null,
    repeat: false,
    role,
    speed: 1,
    volume: 1,
  };
}

/** A channel radio as the session schema accepts it, or null. */
export function normalizeRadio(value: unknown): Radio | null {
  const parsed = radioSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
