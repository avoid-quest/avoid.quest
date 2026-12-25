import type { Radio } from "@/lib/audio";
import {
  BROWSER_AUDIO_NAME,
  canShareTabAudio,
} from "@/lib/audio/playback/display-audio";
import { lazyTrackRequest } from "@/lib/platform-stream-refresh";
import type { Platform } from "@/lib/platform-types";

const AUDIO_INPUT_PLATFORM_ID = -3;
export const STATIC_AUDIO_PLATFORM_ID = -4;
const SEARCH_ALL_PLATFORM_ID = -6;
const RADIO_GARDEN_PLATFORM_ID = -7;
export const BANDCAMP_PLATFORM_ID = -8;
const SOUNDCLOUD_PLATFORM_ID = -9;
const YOUTUBE_PLATFORM_ID = -10;
const BROWSER_AUDIO_PLATFORM_ID = -11;
// -12, -13 and -14 were the retired Spotify, Mixcloud and radio show
// tab-sharing tiles; they are not reused.
const MIXCLOUD_PLATFORM_ID = -15;
const RADIO_SHOWS_PLATFORM_ID = -16;

export type DeckSourceLoadIntent =
  | {
      type: "device-input";
      deviceId: string;
      deviceLabel: string;
      capture?: "display";
      sourceUrl?: string;
    }
  | { type: "file"; file: File }
  | { type: "files"; files: readonly File[] }
  | { type: "radio"; radio: Radio | null }
  | { type: "static-audio-url"; url: string }
  | { type: "track"; radio: Radio | null; autoPlay?: boolean }
  | {
      type: "track-url";
      radio: Radio;
      streamUrl: string;
      autoPlay?: boolean;
    };

export type DeckSourceLoadResult = { type: "loaded" };

export type DeckLibrarySourceIntent =
  | { type: "load"; source: DeckSourceLoadIntent }
  | { type: "pending-platform"; platform: Platform };

type PlatformSourceIcon =
  | "audio-input"
  | "bandcamp"
  | "mixcloud"
  | "radio-garden"
  | "radio-shows"
  | "search"
  | "soundcloud"
  | "static-audio"
  | "youtube";

type PlatformSourceDefinition = {
  id: number;
  pendingPlatform: Platform;
  color: string;
  icon: PlatformSourceIcon;
  radio: Radio;
};

export const PLATFORM_SOURCE_DEFINITIONS = [
  {
    color: "#3b82f6",
    icon: "search",
    id: SEARCH_ALL_PLATFORM_ID,
    pendingPlatform: "external",
    radio: {
      description: "Search tracks, shows and stations",
      enabled: true,
      id: SEARCH_ALL_PLATFORM_ID,
      name: "Search all",
      platformMetadata: {
        itemType: "track",
        platform: "bandcamp",
        url: "",
      },
      streamUrl: "",
    },
  },
  {
    color: "#00d084",
    icon: "radio-garden",
    id: RADIO_GARDEN_PLATFORM_ID,
    pendingPlatform: "radiogarden",
    radio: {
      description: "Search worldwide radio stations",
      enabled: true,
      id: RADIO_GARDEN_PLATFORM_ID,
      name: "Radio Garden",
      platformMetadata: {
        channelId: "",
        itemType: "channel",
        platform: "radiogarden",
        url: "",
      },
      streamUrl: "",
    },
  },
  {
    color: "#22c55e",
    icon: "radio-shows",
    id: RADIO_SHOWS_PLATFORM_ID,
    pendingPlatform: "radio-shows",
    radio: {
      description: "Past shows & episodes of radio stations",
      enabled: true,
      id: RADIO_SHOWS_PLATFORM_ID,
      name: "Radio shows",
      platformMetadata: {
        itemType: "episode",
        platform: "radio-shows",
        url: "",
      },
      streamUrl: "",
    },
  },
  {
    color: "#629aa0",
    icon: "bandcamp",
    id: BANDCAMP_PLATFORM_ID,
    pendingPlatform: "bandcamp",
    radio: {
      description: "Tracks & albums from independent artists",
      enabled: true,
      id: BANDCAMP_PLATFORM_ID,
      name: "Bandcamp",
      platformMetadata: {
        itemType: "track",
        platform: "bandcamp",
        url: "",
      },
      streamUrl: "",
    },
  },
  {
    color: "#ff7700",
    icon: "soundcloud",
    id: SOUNDCLOUD_PLATFORM_ID,
    pendingPlatform: "soundcloud",
    radio: {
      description: "Tracks, mixes & DJ sets",
      enabled: true,
      id: SOUNDCLOUD_PLATFORM_ID,
      name: "SoundCloud",
      platformMetadata: {
        itemType: "track",
        platform: "soundcloud",
        url: "",
      },
      streamUrl: "",
    },
  },
  {
    color: "#5000ff",
    icon: "mixcloud",
    id: MIXCLOUD_PLATFORM_ID,
    pendingPlatform: "mixcloud",
    radio: {
      description: "DJ mixes & podcasts",
      enabled: true,
      id: MIXCLOUD_PLATFORM_ID,
      name: "Mixcloud",
      platformMetadata: {
        itemType: "show",
        platform: "mixcloud",
        url: "",
      },
      streamUrl: "",
    },
  },
  {
    color: "#ff0000",
    icon: "youtube",
    id: YOUTUBE_PLATFORM_ID,
    pendingPlatform: "youtube",
    radio: {
      description: "Music videos & audio",
      enabled: true,
      id: YOUTUBE_PLATFORM_ID,
      name: "YouTube",
      platformMetadata: {
        itemType: "video",
        platform: "youtube",
        url: "",
      },
      streamUrl: "",
    },
  },
  {
    color: "#8b5cf6",
    icon: "static-audio",
    id: STATIC_AUDIO_PLATFORM_ID,
    pendingPlatform: "static-audio",
    radio: {
      description: "Load from file or URL (MP3, M3U, etc.)",
      enabled: true,
      id: STATIC_AUDIO_PLATFORM_ID,
      name: "Audio file",
      platformMetadata: {
        displayName: "",
        duration: 0,
        fileName: "",
        fileSize: 0,
        isLocal: true,
        itemType: "track",
        mimeType: "",
        platform: "static-audio",
        streamUrl: "",
        url: "",
      },
      streamUrl: "",
    },
  },
  {
    color: "#10b981",
    icon: "audio-input",
    id: AUDIO_INPUT_PLATFORM_ID,
    pendingPlatform: "device-input",
    radio: {
      description: "Route mic/line-in from your audio interface",
      enabled: true,
      id: AUDIO_INPUT_PLATFORM_ID,
      name: "Audio input",
      platformMetadata: {
        channelCount: 2,
        channelSelection: { left: 0, right: 1 },
        deviceId: "",
        deviceLabel: "",
        itemType: "track",
        platform: "device-input",
        url: "",
      },
      streamUrl: "",
    },
  },
  {
    color: "#22c55e",
    icon: "audio-input",
    id: BROWSER_AUDIO_PLATFORM_ID,
    pendingPlatform: "browser-audio",
    radio: {
      description: "Share audio from another browser tab",
      enabled: true,
      id: BROWSER_AUDIO_PLATFORM_ID,
      name: BROWSER_AUDIO_NAME,
      streamUrl: "",
    },
  },
] as const satisfies readonly PlatformSourceDefinition[];

/**
 * Spotify plays pasted links only, so no library tile searches it; its
 * Tracks wear this colour.
 */
export const SPOTIFY_SOURCE_STYLE = {
  color: "#1db954",
  icon: "spotify",
} as const;

export const PLATFORM_ITEMS: Radio[] = PLATFORM_SOURCE_DEFINITIONS.map(
  ({ radio }) => radio
);

/** The sources this browser can play from. */
export function availablePlatformItems(): Radio[] {
  return canShareTabAudio()
    ? PLATFORM_ITEMS
    : PLATFORM_ITEMS.filter(({ id }) => id !== BROWSER_AUDIO_PLATFORM_ID);
}

export function getPlatformSourceDefinition(
  radio: Radio
): PlatformSourceDefinition | null {
  return PLATFORM_SOURCE_DEFINITIONS.find(({ id }) => id === radio.id) ?? null;
}

export function isPlatformPlaceholderItem(radio: Radio): boolean {
  return getPlatformSourceDefinition(radio) !== null;
}

export function getPlatformFromPlaceholderItem(radio: Radio): Platform | null {
  return (
    getPlatformSourceDefinition(radio)?.pendingPlatform ??
    radio.platformMetadata?.platform ??
    null
  );
}

export function getPlatformSourceColor(platform: Platform | null): string {
  if (platform === "spotify") {
    return SPOTIFY_SOURCE_STYLE.color;
  }
  return (
    PLATFORM_SOURCE_DEFINITIONS.find(
      ({ pendingPlatform }) => pendingPlatform === platform
    )?.color ?? "#ff7700"
  );
}

export function getDeckLibrarySourceIntent(
  radio: Radio
): DeckLibrarySourceIntent {
  const definition = getPlatformSourceDefinition(radio);
  if (!definition) {
    // The first of a long list is asked for its address before it is there.
    const isLazy = lazyTrackRequest(radio.streamUrl) !== null;
    return {
      source: { radio, type: isLazy ? "track" : "radio" },
      type: "load",
    };
  }
  return { platform: definition.pendingPlatform, type: "pending-platform" };
}
