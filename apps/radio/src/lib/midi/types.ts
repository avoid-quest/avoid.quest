import type { MidiBinding } from "@avoid.quest/media/midi";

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
  sends?: MidiBinding["sends"];
  transform?: MidiTransform;
};

export type MidiAction = {
  targetId: MidiTargetId;
  label: string;
  group: string;
  type: "button" | "continuous";
  dispatch: (value: number) => void;
  knob?: {
    mapping: { x: (value: number) => number; y: (travel: number) => number };
    now: () => number | undefined;
  };
  range?: { min: number; max: number; step: number };
  formerly?: MidiTargetId;
  retired?: boolean;
};
