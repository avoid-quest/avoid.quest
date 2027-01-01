import type { RadioMetadataConfig } from "@/lib/metadata/types";
import type { PlatformMetadata } from "@/lib/platform-types";

import type { FilterType } from "../effects/types.js";
import type { StreamFormat } from "./stream-format.js";

export type Radio = {
  id?: string | number;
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
  isSystem?: boolean;
};

export function generateErrorId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `err_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export type AudioError = {
  id: string;
  message: string;
  code: AudioErrorCode;
  radio?: Radio;
  timestamp: number;
};

export type AudioErrorCode = "PLAYBACK_FAILED" | "PLAY_ERROR";

export type FilterConfig = {
  enabled: boolean;
  type: FilterType;
  frequency: number;
  Q: number;
  gain: number;
};

export type ChannelSelection = {
  left: number;
  right: number;
};
