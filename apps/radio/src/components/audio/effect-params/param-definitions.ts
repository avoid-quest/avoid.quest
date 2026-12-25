import { formatPan } from "@/components/radio/dj/shared/format-utils";

/** How Radio writes what isn't an effect's own: openDAW writes those itself. */
export const paramFormatters = {
  default: (value: number) => value.toFixed(2),
  frequency: (freq: number) => {
    if (freq >= 1000) {
      return `${(freq / 1000).toFixed(1)} kHz`;
    }
    return `${freq.toFixed(0)} Hz`;
  },
  gain: (gain: number) => `${gain > 0 ? "+" : ""}${gain.toFixed(1)} dB`,
  linearGain: (value: number) => {
    if (value === 0) {
      return "-∞ dB";
    }
    const db = 20 * Math.log10(value);
    return `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;
  },
  pan: formatPan,
  q: (value: number) => value.toFixed(2),
};
