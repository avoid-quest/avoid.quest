import type { Radio } from "@/lib/audio";
import type { FileAudioMetadata } from "@/lib/audio/file-metadata";
import { localAudioUrls } from "@/lib/audio/local-audio-playlist";
import {
  getCurrentTrackIndex,
  isCollection,
} from "@/lib/external-url/metadata-helpers";

import { getRetainedNodeGraphs, nodeStore } from "./node-store";
import { isRadioSourceNode } from "./schema";
import type { RadioSourceNodeType } from "./schema";

const TRACK_PLATFORMS: ReadonlySet<string> = new Set([
  "bandcamp",
  "mixcloud",
  "radio-shows",
  "soundcloud",
  "spotify",
  "youtube",
]);

const FILE_PLATFORMS: ReadonlySet<string> = new Set([
  "local-file",
  "static-audio",
]);

type RadioLike = { platformMetadata?: unknown; streamUrl: string };

function platformOf(radio: RadioLike | null | undefined): string {
  const metadata = radio?.platformMetadata;
  return metadata && typeof metadata === "object" && "platform" in metadata
    ? String(metadata.platform)
    : "";
}

export function sourceTypeForRadio(radio: RadioLike): RadioSourceNodeType {
  const platform = platformOf(radio);
  if (TRACK_PLATFORMS.has(platform)) {
    return "platform";
  }
  return FILE_PLATFORMS.has(platform) ? "file" : "station";
}

const PLATFORM_LABELS: Readonly<Record<string, string>> = {
  bandcamp: "Bandcamp",
  "local-file": "Local file",
  mixcloud: "Mixcloud",
  "radio-shows": "Radio show",
  soundcloud: "SoundCloud",
  spotify: "Spotify",
  "static-audio": "Audio file",
  youtube: "YouTube",
};

export function trackSubtitle(radio: Radio): string {
  const metadata = radio.platformMetadata;
  const label = PLATFORM_LABELS[metadata?.platform ?? ""] ?? "Track";
  if (!(metadata && isCollection(metadata) && "tracks" in metadata)) {
    return label;
  }
  const count = metadata.tracks?.length ?? 0;
  if (count === 0) {
    return label;
  }
  const index = getCurrentTrackIndex(metadata, radio.streamUrl);
  return `${label} · Track ${index + 1} of ${count}`;
}

export function isTrackRadio(radio: RadioLike | null | undefined): boolean {
  return radio ? sourceTypeForRadio(radio) !== "station" : false;
}

function isLocalFileRadio(radio: Radio | null | undefined): boolean {
  return localAudioUrls(radio).length > 0;
}

const pickedFileUrls = new Set<string>();
const soundFileReferences = new Map<string, number>();
let cleanupQueued = false;

export function releaseUnusedLocalFileUrls(): void {
  const retained = new Set(soundFileReferences.keys());
  for (const graph of getRetainedNodeGraphs()) {
    for (const node of graph.nodes) {
      if (isRadioSourceNode(node) && node.data.radio) {
        for (const url of localAudioUrls(node.data.radio)) {
          retained.add(url);
        }
      }
    }
  }
  for (const url of pickedFileUrls) {
    if (!retained.has(url)) {
      URL.revokeObjectURL(url);
      pickedFileUrls.delete(url);
    }
  }
}

function scheduleFileCleanup(): void {
  if (cleanupQueued) {
    return;
  }
  cleanupQueued = true;
  queueMicrotask(() => {
    cleanupQueued = false;
    releaseUnusedLocalFileUrls();
  });
}

let observedNodeState = nodeStore.state;
nodeStore.subscribe((state) => {
  const previous = observedNodeState;
  observedNodeState = state;
  if (previous.graph !== state.graph || previous.history !== state.history) {
    scheduleFileCleanup();
  }
});

export function retainLocalFileUrl(url: string): () => void {
  if (!pickedFileUrls.has(url)) {
    return () => undefined;
  }
  soundFileReferences.set(url, (soundFileReferences.get(url) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const remaining = (soundFileReferences.get(url) ?? 1) - 1;
    if (remaining > 0) {
      soundFileReferences.set(url, remaining);
    } else {
      soundFileReferences.delete(url);
    }
    scheduleFileCleanup();
  };
}

export function keepLocalFileUrl(url: string): void {
  if (url.startsWith("blob:")) {
    pickedFileUrls.add(url);
  }
}

export function isLocalFileGone(radio: Radio | null | undefined): boolean {
  return (
    isLocalFileRadio(radio) &&
    localAudioUrls(radio).some((url) => !pickedFileUrls.has(url))
  );
}

export function forgetLocalFileUrls(): void {
  pickedFileUrls.clear();
  soundFileReferences.clear();
}

export function localFileRadio(
  nodeId: string,
  metadata: FileAudioMetadata
): Radio {
  return {
    description: "Local File",
    enabled: true,
    id: `local-file-${nodeId}-${Date.now()}`,
    name: metadata.displayName,
    platformMetadata: {
      itemType: "track",
      platform: "local-file",
      url: "",
      ...metadata,
    },
    streamUrl: metadata.objectUrl,
  };
}
