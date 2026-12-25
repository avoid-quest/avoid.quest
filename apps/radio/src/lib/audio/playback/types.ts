import type { RadioMetadataConfig } from "@/lib/metadata/types";
import type { PlatformMetadata } from "@/lib/platform-types";

import type { FilterType } from "../dsp/effects/types.js";
import type { StreamFormat } from "./stream-format.js";

/**
 * Radio station/stream configuration
 */
export type Radio = {
  id?: string | number;
  /** Immutable public catalog identity; separate from the listener's local id. */
  publicId?: string;
  name: string;
  streamUrl: string;
  streamFormat?: StreamFormat;
  logoUrl?: string;
  description?: string;
  websiteUrl?: string;
  placeTitle?: string;
  countryTitle?: string;
  order?: number;
  enabled?: boolean;
  platformMetadata?: PlatformMetadata;
  metadataConfig?: RadioMetadataConfig;
  /** Whether this is a system-provided radio (from const.ts defaults) */
  isSystem?: boolean;
};

/**
 * Generate a unique error tracking ID
 */
export function generateErrorId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `err_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Error information for audio playback issues
 */
export type AudioError = {
  /** Unique identifier for error tracking/correlation */
  id: string;
  message: string;
  code: AudioErrorCode;
  radio?: Radio;
  timestamp: number;
};

/**
 * Error codes for audio playback
 */
export type AudioErrorCode = "PLAYBACK_FAILED" | "PLAY_ERROR";

/** A deck's own filter. */
export type FilterConfig = {
  enabled: boolean;
  type: FilterType;
  frequency: number;
  Q: number;
  gain: number;
};

/** Which channels of an input play left and right, from 0. The same one twice is mono. */
export type ChannelSelection = {
  left: number;
  right: number;
};
