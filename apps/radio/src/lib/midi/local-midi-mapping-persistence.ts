import { captureError } from "@avoid.quest/error";

import { getBrowserStorage } from "@/lib/browser-storage";

import type { MidiMappingPersistence, StoredMidiControl } from "./midi-control";
import { isRecord, readMidiMapping } from "./midi-mapping";
import { MIDI_STORAGE_KEY } from "./storage-key";

function parseStoredMidiControl(value: unknown): StoredMidiControl | null {
  if (!(isRecord(value) && isRecord(value.state))) {
    return null;
  }
  const { version } = value;
  const { activePresetId, enabled, mappings } = value.state;
  if (!(
    typeof version === "number" &&
    (activePresetId === null || typeof activePresetId === "string") &&
    typeof enabled === "boolean" &&
    Array.isArray(mappings)
  )) {
    return null;
  }
  if (version < 2) {
    return { state: { activePresetId, enabled, mappings }, version };
  }
  const read = mappings.flatMap((mapping) => readMidiMapping(mapping) ?? []);
  return read.length === mappings.length
    ? { state: { activePresetId, enabled, mappings: read }, version }
    : null;
}

export function createLocalMidiMappingPersistence(): MidiMappingPersistence {
  return {
    read() {
      const storage = getBrowserStorage("localStorage");
      if (!storage) {
        return null;
      }
      try {
        const value = storage.getItem(MIDI_STORAGE_KEY);
        if (!value) {
          return null;
        }
        const parsed: unknown = JSON.parse(value);
        return parseStoredMidiControl(parsed);
      } catch {
        return null;
      }
    },
    write(value) {
      try {
        getBrowserStorage("localStorage")?.setItem(
          MIDI_STORAGE_KEY,
          JSON.stringify(value)
        );
      } catch (error) {
        captureError(error, {
          operation: "persistMidiMappings",
          surface: "ui",
        });
        // Mapping updates remain usable when browser storage is unavailable.
      }
    },
  };
}
