import { describeEffect } from "@avoid.quest/media/opendaw";
import {
  ClockIcon,
  FilterIcon,
  FireExtinguisherIcon,
  GaugeIcon,
  RadioIcon,
  WavesIcon,
  ZapIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const ICONS: readonly (readonly [tag: string, icon: LucideIcon])[] = [
  ["delay", ClockIcon],
  ["reverb", WavesIcon],
  ["limiter", GaugeIcon],
  ["dynamics", FireExtinguisherIcon],
  ["distortion", ZapIcon],
  ["pitch", RadioIcon],
  ["vocal", RadioIcon],
  ["stereo", RadioIcon],
  ["modulation", WavesIcon],
];

export const effectIcon = (type: string): LucideIcon => {
  const tags = describeEffect(type)?.tags ?? [];
  return ICONS.find(([tag]) => tags.includes(tag))?.[1] ?? FilterIcon;
};
