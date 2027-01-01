import type { Player } from "@avoid.quest/media/player";

import type { DeckTrack } from "./track";

export const pressPause = (
  { state, turn }: Pick<Player<DeckTrack>, "state" | "turn">,
  channelId: string
): void => {
  if (state.channels[channelId]?.paused === false) {
    turn(`${channelId}:play`);
  }
};
