import type { LiveStatus } from "@avoid.quest/sources";
import type { z } from "zod";
import type { radioMetadataConfigSchema } from "./schema";

export type { BroadcastProgramme, LiveStatus } from "@avoid.quest/sources";

export type RadioMetadataConfig = z.infer<typeof radioMetadataConfigSchema>;

export type RadioMetadataErrorCode =
  | "RADIO_METADATA_URL_REQUIRED"
  | "RADIO_METADATA_INVALID_URL"
  | "RADIO_METADATA_INTERNAL_ADDRESS"
  | "RADIO_METADATA_HOSTNAME_RESOLUTION_FAILED"
  | "RADIO_METADATA_UNSUPPORTED"
  | "RADIO_METADATA_TIMEOUT"
  | "RADIO_METADATA_UPSTREAM_ERROR";

export type RadioMetadataResponse =
  | { ok: true; data: LiveStatus; refreshAfterMs?: number }
  | {
      ok: false;
      error: {
        code: RadioMetadataErrorCode;
        message: string;
      };
    };
