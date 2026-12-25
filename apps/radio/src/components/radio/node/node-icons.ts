import {
  ActivityIcon,
  ArrowLeftRightIcon,
  AudioLinesIcon,
  BlendIcon,
  ClockIcon,
  FileAudioIcon,
  FilterIcon,
  MergeIcon,
  MicIcon,
  MonitorSpeakerIcon,
  MoveHorizontalIcon,
  MusicIcon,
  PianoIcon,
  RadioIcon,
  ShuffleIcon,
  SlidersHorizontalIcon,
  SpeakerIcon,
  SplitIcon,
  Volume2Icon,
  WavesIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { effectIcon } from "@/components/audio/effect-constants";
import { isEffectNodeType } from "@/lib/node-graph/catalogue";
import type { NodeType } from "@/lib/node-graph/schema";

/**
 * The icon tile a node type wears on the canvas and in the palette. Effects
 * keep the icons the effect rack gives them, but the splits and Merge read
 * as routing; category reads from the tile, never from a header colour.
 */
const NODE_ICONS: Partial<Record<NodeType, LucideIcon>> = {
  AudioEffectComposite: SplitIcon,
  clock: ClockIcon,
  crossfade: BlendIcon,
  curve: ActivityIcon,
  deviceIn: MicIcon,
  deviceOut: MonitorSpeakerIcon,
  envelope: ActivityIcon,
  file: FileAudioIcon,
  filter: FilterIcon,
  follower: ActivityIcon,
  FrequencySplit: AudioLinesIcon,
  gain: Volume2Icon,
  lfo: WavesIcon,
  macro: SlidersHorizontalIcon,
  merge: MergeIcon,
  midiIn: PianoIcon,
  MidSideComposite: ArrowLeftRightIcon,
  multiEnvelope: ActivityIcon,
  pan: MoveHorizontalIcon,
  platform: MusicIcon,
  randomiser: ShuffleIcon,
  shapedLfo: WavesIcon,
  slew: MoveHorizontalIcon,
  speakers: SpeakerIcon,
  station: RadioIcon,
  steps: AudioLinesIcon,
  StereoComposite: ArrowLeftRightIcon,
};

export function nodeIcon(type: NodeType): LucideIcon {
  const own = NODE_ICONS[type];
  if (own) {
    return own;
  }
  if (isEffectNodeType(type)) {
    return effectIcon(type);
  }
  return RadioIcon;
}
