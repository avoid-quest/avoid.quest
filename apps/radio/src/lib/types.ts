import { Hex } from "effect/encoding";

import type { Radio } from "@/lib/audio";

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
  settings: Settings;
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
    node?: { graph: unknown; masterVolume?: number };
    multiple?: unknown;
  };
};

export type ImportMode = "replace" | "merge";

/**
 * A v4 UUID. `crypto.randomUUID` is missing in non-secure contexts and
 * Safari iOS < 15.4; `getRandomValues` is not.
 */
export function generateId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // Version 4, variant 10xx.
  bytes[6] = 0x40 + (bytes[6] % 0x10);
  bytes[8] = 0x80 + (bytes[8] % 0x40);
  const hex = Hex.encode(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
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
};
