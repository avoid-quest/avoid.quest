import type { MidiMapping, MidiMessageType, MidiTargetId } from "./types";

export type MidiPreset = {
  id: string;
  name: string;
  vendor: string;
  mappings: MidiMapping[];
};

function mapping(
  channel: number,
  control: number,
  type: MidiMessageType,
  targetId: MidiTargetId
): MidiMapping {
  return { channel, control, targetId, type };
}

const PIONEER_DDJ_200: MidiPreset = {
  id: "pioneer-ddj-200",
  mappings: [
    mapping(0, 0x0b, "note", "deck-a:play-pause"),
    mapping(0, 0x0c, "note", "deck-a:cue"),
    mapping(0, 0x13, "cc", "deck-a:volume"),
    mapping(0, 0x0d, "cc", "deck-a:speed"),
    mapping(0, 0x17, "cc", "deck-a:filter"),
    mapping(0, 0x1a, "cc", "deck-a:effects-drywet"),

    mapping(1, 0x0b, "note", "deck-b:play-pause"),
    mapping(1, 0x0c, "note", "deck-b:cue"),
    mapping(1, 0x13, "cc", "deck-b:volume"),
    mapping(1, 0x0d, "cc", "deck-b:speed"),
    mapping(1, 0x17, "cc", "deck-b:filter"),
    mapping(1, 0x1a, "cc", "deck-b:effects-drywet"),

    mapping(0, 0x1f, "cc", "mixer:crossfader"),
    mapping(0, 0x05, "cc", "mixer:master-volume"),
  ],
  name: "Pioneer DDJ-200",
  vendor: "Pioneer DJ",
};

const NUMARK_DJ2GO2_TOUCH: MidiPreset = {
  id: "numark-dj2go2-touch",
  mappings: [
    mapping(0, 0x3b, "note", "deck-a:play-pause"),
    mapping(0, 0x33, "note", "deck-a:cue"),
    mapping(0, 0x07, "cc", "deck-a:volume"),
    mapping(0, 0x09, "cc", "deck-a:speed"),
    mapping(0, 0x0e, "cc", "deck-a:filter"),

    mapping(0, 0x42, "note", "deck-b:play-pause"),
    mapping(0, 0x3c, "note", "deck-b:cue"),
    mapping(0, 0x08, "cc", "deck-b:volume"),
    mapping(0, 0x0a, "cc", "deck-b:speed"),
    mapping(0, 0x0f, "cc", "deck-b:filter"),

    mapping(0, 0x03, "cc", "mixer:crossfader"),
    mapping(0, 0x06, "cc", "mixer:master-volume"),
  ],
  name: "Numark DJ2GO2 Touch",
  vendor: "Numark",
};

const GENERIC_2_DECK: MidiPreset = {
  id: "generic-2-deck",
  mappings: [
    mapping(0, 0x30, "note", "deck-a:play-pause"),
    mapping(0, 0x32, "note", "deck-a:cue"),
    mapping(0, 0x07, "cc", "deck-a:volume"),
    mapping(0, 0x01, "cc", "deck-a:speed"),
    mapping(0, 0x4a, "cc", "deck-a:filter"),
    mapping(0, 0x5b, "cc", "deck-a:effects-drywet"),
    mapping(0, 0x0a, "cc", "deck-a:pan"),

    mapping(1, 0x30, "note", "deck-b:play-pause"),
    mapping(1, 0x32, "note", "deck-b:cue"),
    mapping(1, 0x07, "cc", "deck-b:volume"),
    mapping(1, 0x01, "cc", "deck-b:speed"),
    mapping(1, 0x4a, "cc", "deck-b:filter"),
    mapping(1, 0x5b, "cc", "deck-b:effects-drywet"),
    mapping(1, 0x0a, "cc", "deck-b:pan"),

    mapping(0, 0x11, "cc", "mixer:crossfader"),
    mapping(0, 0x0c, "cc", "mixer:master-volume"),
    mapping(0, 0x0d, "cc", "mixer:headphone-volume"),
  ],
  name: "Generic 2-Deck",
  vendor: "Generic",
};

export const MIDI_PRESETS: MidiPreset[] = [
  PIONEER_DDJ_200,
  NUMARK_DJ2GO2_TOUCH,
  GENERIC_2_DECK,
];

export function getMidiPresetById(id: string): MidiPreset | undefined {
  return MIDI_PRESETS.find((p) => p.id === id);
}
