/**
 * MIDI System Types
 *
 * Shared type definitions for the MIDI subsystem.
 */

import type { MidiBinding } from "@avoid.quest/media/midi";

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
  /** What an endless knob or a button sends instead of where it stands. */
  sends?: MidiBinding["sends"];
  transform?: MidiTransform;
};

export type MidiAction = {
  targetId: MidiTargetId;
  label: string;
  group: string;
  type: "button" | "continuous";
  dispatch: (value: number) => void;
  /** Its value now, and the one that a knob gives from 0 to 1: a knob waits until it meets it. */
  knob?: {
    mapping: { x: (value: number) => number; y: (travel: number) => number };
    now: () => number | undefined;
  };
  range?: { min: number; max: number; step: number };
  /** Where its mappings were saved while it had another name. */
  formerly?: MidiTargetId;
  /** Only for mappings saved before the control went; not offered to learn. */
  retired?: boolean;
};
