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
  /** Only for mappings saved before the control went; not offered to learn. */
  retired?: boolean;
};
