import { applyMidiTransform } from "@avoid.quest/audio/midi";

/**
 * MIDI System Types
 *
 * Shared type definitions for the MIDI subsystem.
 */

/** Target address for a MIDI-controllable parameter (e.g. "deck-a:volume", "deck-a:effect:<id>:delayTime") */
export type MidiTargetId = string;

export type MidiMessageType = "cc" | "note";

export type MidiTransform = {
  invert: boolean;
  min: number;
  max: number;
  curve: "linear" | "log" | "exp";
};

export const DEFAULT_TRANSFORM: MidiTransform = {
  curve: "linear",
  invert: false,
  max: 1,
  min: 0,
};

/** Apply transform pipeline: invert -> curve -> range clamp */
export function applyTransform(
  normalized: number,
  transform: Partial<MidiTransform>
): number {
  const t: MidiTransform = { ...DEFAULT_TRANSFORM, ...transform };
  return applyMidiTransform(normalized * 127, t);
}

export type MidiMapping = {
  channel: number;
  control: number;
  type: MidiMessageType;
  targetId: MidiTargetId;
  transform?: MidiTransform;
};

export type MidiAction = {
  targetId: MidiTargetId;
  label: string;
  group: string;
  type: "button" | "continuous";
  dispatch: (value: number) => void;
  range?: { min: number; max: number; step: number };
};

export type MidiDeviceInfo = {
  id: string;
  name: string;
  manufacturer: string;
  state: "connected" | "disconnected";
  type: "input" | "output";
};
