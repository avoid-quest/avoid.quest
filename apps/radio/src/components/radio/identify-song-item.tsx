// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { namesItsSong } from "@avoid.quest/sources";
import { DropdownMenuItem } from "@avoid.quest/ui";
import { Music2Icon } from "lucide-react";
import type { RefObject } from "react";

import { AudioManager } from "@/lib/audio";
import type { Radio } from "@/lib/audio";
import { getDeckProgress } from "@/lib/on-player/sound";
import { usePlayingSound } from "@/lib/stores/playback-runtime-store";
import {
  askSong,
  stationKey,
  stopSongQuestion,
  useSongQuestion,
} from "@/lib/stores/song-question-store";

/** Only a release says which song it is. Its length is the one of the track that plays, not of its album. */
function saysItsSong({ platformMetadata }: Radio, soundId: string): boolean {
  const progress =
    getDeckProgress(soundId) ??
    AudioManager.getInstance().getTrackProgress(soundId);
  const artist =
    platformMetadata && "artist" in platformMetadata
      ? platformMetadata.artist
      : undefined;
  return namesItsSong({
    creator: artist ? { name: artist } : undefined,
    durationSec: progress?.duration,
    source: platformMetadata?.platform,
  });
}

export type SongPlace = {
  /** Where the answer is shown, e.g. a deck. Each place has one question. */
  place: string;
  /** The sound that plays, or `null` while none does. By default the one of the channel `place`. */
  soundId?: string | null;
};

/** The entry of a "…" menu that asks which song plays. Only for what plays now, and doesn't say it. */
export function IdentifySongItem({
  opener,
  place,
  radio,
  soundId: givenSoundId,
}: SongPlace & {
  /** The menu's button, where the keyboard goes back to once the answer is closed. */
  opener: RefObject<HTMLElement | null>;
  radio: Radio;
}) {
  const channelSoundId = usePlayingSound(place);
  const soundId = givenSoundId === undefined ? channelSoundId : givenSoundId;
  const question = useSongQuestion(place, stationKey(radio));
  const isListening = question !== null && "attempt" in question;
  if (!isListening && (soundId === null || saysItsSong(radio, soundId))) {
    return null;
  }

  const handleClick = (event: React.MouseEvent) => {
    event.stopPropagation();
    if (isListening) {
      stopSongQuestion(place);
    } else if (soundId !== null) {
      void askSong(place, radio, soundId, opener.current);
    }
  };
  return (
    <DropdownMenuItem onClick={handleClick}>
      <Music2Icon />
      {isListening ? "Stop listening" : "Identify song"}
    </DropdownMenuItem>
  );
}
