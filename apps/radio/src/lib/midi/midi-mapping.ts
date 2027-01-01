import { DEFAULT_TRANSFORM } from "./types";
import type { MidiMapping, MidiTransform } from "./types";

type StoredMidiMapping = Omit<MidiMapping, "transform"> & {
  transform?: Partial<MidiTransform>;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMidiTransform(value: unknown): value is Partial<MidiTransform> {
  return (
    isRecord(value) &&
    (value.invert === undefined || typeof value.invert === "boolean") &&
    (value.min === undefined || typeof value.min === "number") &&
    (value.max === undefined || typeof value.max === "number") &&
    (value.curve === undefined ||
      value.curve === "linear" ||
      value.curve === "log" ||
      value.curve === "exp")
  );
}

function isMidiMapping(value: unknown): value is StoredMidiMapping {
  return (
    isRecord(value) &&
    typeof value.channel === "number" &&
    typeof value.control === "number" &&
    typeof value.targetId === "string" &&
    (value.type === "cc" || value.type === "note") &&
    (value.sends === undefined ||
      value.sends === "offset" ||
      value.sends === "press" ||
      value.sends === "signed") &&
    (value.transform === undefined || isMidiTransform(value.transform))
  );
}

/** A saved mapping with all of its transform, or undefined for what isn't one. */
export function readMidiMapping(value: unknown): MidiMapping | undefined {
  if (!isMidiMapping(value)) {
    return undefined;
  }
  const { transform, ...mapping } = value;
  return {
    ...mapping,
    ...(transform ? { transform: { ...DEFAULT_TRANSFORM, ...transform } } : {}),
  };
}
