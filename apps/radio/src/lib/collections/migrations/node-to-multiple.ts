import { DEFAULT_EFFECT_TEMPO } from "@avoid.quest/media/opendaw";

import { isStored } from "@/lib/audio/effects/old-names";
import type { Radio } from "@/lib/audio/playback/types";
import { getBrowserStorage } from "@/lib/browser-storage";
import { laneChannelId } from "@/lib/node-graph/identifiers";

import {
  createDefaultChannel,
  parsePlaybackSessionRecord,
} from "../playback-session-schema";
import type {
  PlaybackChannelRecord,
  PlaybackSessionRecord,
} from "../playback-session-schema";
import type { playbackSessionsCollection } from "../playback-sessions";
import type { settingsCollection } from "../settings";
import {
  LEGACY_MULTIPLE_SESSION_ID,
  MULTIPLE_BACKUP_STORAGE_KEY,
  readLegacyRadio,
  writeLegacyRecord,
} from "./legacy-records";

const SETTINGS_ID = "app-settings";

type BackupStorage = Pick<Storage, "getItem">;

type MultipleChannelRecord = Omit<PlaybackChannelRecord, "role"> & {
  role: "multiple";
};

export type MultipleSessionRecord = Omit<
  PlaybackSessionRecord,
  "channels" | "graph" | "id"
> & {
  channels: MultipleChannelRecord[];
  id: "multiple";
};

function getMultipleChannelId(radio: Pick<Radio, "id" | "name">): string {
  return `multi:${String(radio.id ?? radio.name)}`;
}

export function parseMultipleSessionRecord(
  value: unknown
): MultipleSessionRecord {
  if (!(isStored(value) && value.id === "multiple")) {
    throw new Error("Expected a multiple session");
  }
  const channels = Array.isArray(value.channels) ? value.channels : [];
  const { graph: _graph, ...session } = parsePlaybackSessionRecord({
    ...value,
    channels: channels.map((channel: unknown) =>
      isStored(channel) && channel.role === "multiple"
        ? {
            ...channel,
            radio: readLegacyRadio(channel.radio) ?? channel.radio,
            role: "node",
          }
        : channel
    ),
    id: "node",
  });
  return {
    ...session,
    channels: session.channels.map((channel) => ({
      ...channel,
      role: "multiple",
    })),
    id: "multiple",
  };
}

export function buildMultipleSessionFromNodeSession(
  node: Pick<PlaybackSessionRecord, "channels" | "graph" | "masterVolume">
): MultipleSessionRecord {
  const stationLaneIds = new Set(
    (node.graph?.nodes ?? [])
      .filter((graphNode) => graphNode.type === "station")
      .map((graphNode) => laneChannelId(graphNode.id))
  );
  const channelIds = new Set<string>();
  const channels = [...node.channels]
    .toSorted((a, b) => a.order - b.order)
    .flatMap((lane): MultipleChannelRecord[] => {
      if (!(lane.radio && stationLaneIds.has(lane.id))) {
        return [];
      }
      const id = getMultipleChannelId(lane.radio);
      if (channelIds.has(id)) {
        return [];
      }
      channelIds.add(id);
      return [
        {
          ...createDefaultChannel(id, "node", channelIds.size - 1),
          muted: lane.muted,
          radio: lane.radio,
          role: "multiple",
          volume: lane.volume,
        },
      ];
    });
  return {
    activeChannelId: null,
    channels,
    crossfadePosition: 0.5,
    headphoneVolume: 1,
    id: "multiple",
    masterVolume: node.masterVolume,
    tempo: DEFAULT_EFFECT_TEMPO,
  };
}

export function readMultipleBackup(
  storage: BackupStorage | null
): { mode: string | null; session: MultipleSessionRecord } | null {
  try {
    const raw = storage?.getItem(MULTIPLE_BACKUP_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const backup: unknown = JSON.parse(raw);
    if (!isStored(backup)) {
      return null;
    }
    return {
      mode: typeof backup.mode === "string" ? backup.mode : null,
      session: parseMultipleSessionRecord(backup.session),
    };
  } catch {
    return null;
  }
}

type NodeToMultipleOptions = {
  sessions: typeof playbackSessionsCollection;
  settings: typeof settingsCollection;
  storage?: BackupStorage | null;
};

export async function migrateNodeToMultiple({
  sessions,
  settings,
  storage = getBrowserStorage("localStorage") ?? null,
}: NodeToMultipleOptions): Promise<void> {
  if (!sessions.state.has(LEGACY_MULTIPLE_SESSION_ID)) {
    const node = sessions.state.get("node");
    const fromLanes = buildMultipleSessionFromNodeSession({
      channels: node?.channels ?? [],
      graph: node?.graph,
      masterVolume: node?.masterVolume ?? 1,
    });
    const multiple =
      fromLanes.channels.length > 0
        ? fromLanes
        : (readMultipleBackup(storage)?.session ?? fromLanes);
    await writeLegacyRecord(sessions, { ...multiple, id: "multiple" });
  }
  const current = settings.state.get(SETTINGS_ID);
  if (current?.player.mode === "node") {
    await writeLegacyRecord(settings, {
      ...current,
      player: { ...current.player, mode: "multiple" },
    });
  }
}
