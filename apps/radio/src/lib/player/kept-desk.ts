import { getBrowserStorage } from "@/lib/browser-storage";
import { parsePlaybackSessionRecord } from "@/lib/collections/playback-sessions";
import type { PlaybackSessionRecord } from "@/lib/collections/playback-sessions";
import { withOldEffects } from "@/lib/collections/stored-retired-effects";
import {
  forOlderReleases,
  readNewerSource,
} from "@/lib/collections/stored-sources";

import { DESK_KEY } from "./desk-key";

const storage = () => getBrowserStorage("sessionStorage");

export const keepDesk = (desk: PlaybackSessionRecord): void => {
  try {
    storage()?.setItem(
      DESK_KEY,
      JSON.stringify(withOldEffects(desk), forOlderReleases)
    );
  } catch {}
};

export const keptDesk = (
  saved: PlaybackSessionRecord
): PlaybackSessionRecord => {
  const kept = storage()?.getItem(DESK_KEY);
  if (!kept) {
    return saved;
  }
  try {
    const desk = parsePlaybackSessionRecord(JSON.parse(kept, readNewerSource));
    return desk.startedAt === saved.startedAt ? desk : saved;
  } catch {
    return saved;
  }
};
