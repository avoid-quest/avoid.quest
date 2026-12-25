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

/**
 * Keeps the decks of this tab for when DJ mode comes back, also after a reload: in the saved session
 * another tab may have put its own there since.
 */
export const keepDesk = (desk: PlaybackSessionRecord): void => {
  try {
    storage()?.setItem(
      DESK_KEY,
      JSON.stringify(withOldEffects(desk), forOlderReleases)
    );
  } catch {
    // It is full, so what is saved has to do.
  }
};

/** The saved session as this tab had it, unless somebody has reset it since. */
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
    // An older release wrote it.
    return saved;
  }
};
