import { getPlaybackSession } from "@/lib/collections/playback-sessions";

import { modes } from "./current";
import { createDecks } from "./decks";
import { openFake } from "./fake-player";

const SPEAKERS = {
  cueDelayMs: 0,
  cueOutputId: "phones",
  mainDelayMs: 0,
  mainOutputId: "default",
};

/** Radio's decks on a player that makes no sound, for a screen. Call `stop` at the end. */
export function pretendDecks() {
  const fake = openFake();
  const { close, decks, open } = createDecks({ openPlayer: fake.open });
  const last = { decks: modes.decks, player: modes.player };
  modes.decks = decks;
  return {
    ...fake,
    decks,
    /** DJ mode is on, with the saved session. */
    open: () => {
      const session = getPlaybackSession("dj");
      if (!session) {
        throw new Error("There is no DJ session yet");
      }
      open(session, SPEAKERS);
      modes.player = fake.player;
    },
    stop: () => {
      close();
      Object.assign(modes, last);
    },
  };
}
