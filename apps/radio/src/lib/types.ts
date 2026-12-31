import type { Radio } from "@/lib/audio";
import type { FoundSong } from "@/lib/collections/found-songs";

// Re-export Radio type for use in app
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
    /** Merging a backup keeps this browser's own where it says nothing. */
    player: Partial<Settings["player"]>;
  };
  /** The kept songs, in a file backup only. Older releases leave them out. */
  foundSongs?: FoundSong[];
  /** Local NAM bytes referenced by the file backup's Node patch. */
  namModels?: Record<string, string>;
  /**
   * Local NAM models the patch names whose bytes were gone when the backup
   * was made. Their FX import without a model.
   */
  missingNamModels?: string[];
  /**
   * Playback sessions a file backup carries: the Node patch, or a Multiple
   * session from a release before Node, which imports as a Node patch. Both
   * stay untrusted until the import parses them.
   */
  sessions?: {
    node?: { balanced?: unknown; graph?: unknown; masterVolume?: unknown };
    multiple?: unknown;
  };
};

export type ImportMode = "replace" | "merge";

/**
 * Generate a unique ID, with fallback for environments where crypto.randomUUID
 * is unavailable (e.g. Safari iOS < 15.4, non-secure contexts).
 */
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
  /** Kept songs that aren't here yet, if there are any. */
  newSongs?: number;
};
