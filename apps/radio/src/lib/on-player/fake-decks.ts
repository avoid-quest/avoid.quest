import { getPlaybackSession } from "@/lib/collections/playback-sessions";

import { onPlayer } from "./current";
import { createDecksOnPlayer } from "./decks";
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
  const { close, decks, open } = createDecksOnPlayer({ openPlayer: fake.open });
  const last = { decks: onPlayer.decks, player: onPlayer.player };
  onPlayer.decks = decks;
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
      onPlayer.player = fake.player;
    },
    stop: () => {
      close();
      Object.assign(onPlayer, last);
    },
  };
}
