import type { Radio } from "@/lib/audio";
import type { FoundSong } from "@/lib/collections/found-songs";

export type { Radio } from "@/lib/audio";

export type Settings = {
  id?: number;
  player: {
    mode: (typeof playerModes)[number]["value"];
    restoreStateOnLoad?: boolean;
  };
};

export const playerModes = [
  { icon: "list-music", label: "Single", value: "single" },
  { icon: "cable", label: "Node", value: "node" },
  { icon: "swords", label: "DJ", value: "dj" },
] as const;

export type DatabaseExport = {
  version: number;
  exportDate: string;
  radios: Radio[];
  settings: {
    id?: string | number;
    player: Partial<Settings["player"]>;
  };
  foundSongs?: FoundSong[];
  namModels?: Record<string, string>;
  missingNamModels?: string[];
  sessions?: {
    node?: { balanced?: unknown; graph?: unknown; masterVolume?: unknown };
    multiple?: unknown;
  };
};

export type ImportMode = "replace" | "merge";

export function generateId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}-${Math.random().toString(36).slice(2, 9)}`;
}

export type ImportPreview = {
  nodePatch?: {
    masterVolume: number;
    replacesNewerVersion: boolean;
  };
  newRadios: number;
  updatedRadios: number;
  unchangedRadios: number;
  settingsChanged: boolean;
  newSongs?: number;
};
