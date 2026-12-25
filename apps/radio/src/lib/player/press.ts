import type { Player } from "@avoid.quest/media/player";

import type { DeckTrack } from "./track";

/**
 * A press on Pause. The tap on Play lets the browser play before its click comes, and by then the
 * button says Pause: `turn` knows of that tap, and plays on.
 */
export const pressPause = (
  { state, turn }: Pick<Player<DeckTrack>, "state" | "turn">,
  channelId: string
): void => {
  if (state.channels[channelId]?.paused === false) {
    turn(`${channelId}:play`);
  }
};
