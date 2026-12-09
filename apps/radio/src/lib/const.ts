import { CURATED_STATIONS } from "@avoid.quest/sources/radio";
import type { CuratedStation } from "@avoid.quest/sources/radio";

import type { RadioMetadataConfig } from "./metadata/types";
import type { Radio, Settings } from "./types";

function toMetadataConfig(station: CuratedStation): RadioMetadataConfig {
  switch (station.metadataKind) {
    case "airtime-live-info": {
      return {
        kind: "airtime-live-info",
        urls: [...(station.metadataUrls ?? [])],
      };
    }
    case "nts-live-api": {
      return {
        channel: station.channel ?? "1",
        kind: "nts-live-api",
      };
    }
    case "lyl-api":
    case "hkcr-schedule":
    case "radio-alhara-api":
    case "radio-blackout-api":
    case "resonance-extra-api":
    case "icy": {
      return { kind: station.metadataKind };
    }
    default: {
      return {
        kind: station.metadataKind,
        ...(station.metadataUrls?.[0] ? { url: station.metadataUrls[0] } : {}),
      };
    }
  }
}

function toDefaultRadio(station: CuratedStation): Radio {
  return {
    description: station.description,
    isSystem: true,
    logoUrl: station.logoUrl,
    metadataConfig: toMetadataConfig(station),
    // Keep shortName ("HKCR") for persisted station DB compatibility.
    name: station.shortName ?? station.name,
    order: station.order,
    publicId: station.publicId,
    ...(station.streamProtocol === "hls" ? { streamFormat: "hls" } : {}),
    streamUrl: station.streamUrl,
    websiteUrl: station.websiteUrl,
  };
}

export const radios: Radio[] = CURATED_STATIONS.map(toDefaultRadio);

export const settings: Settings = {
  player: {
    mode: "single",
    restoreStateOnLoad: true,
  },
};

/** When this browser last opened the "What's new" list. */
export const CHANGELOG_STORAGE_KEY = "radio-changelog-seen";
