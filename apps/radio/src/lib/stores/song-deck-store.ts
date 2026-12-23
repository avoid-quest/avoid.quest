import type { RecognizedSong } from "@avoid.quest/media/recognize";
import { Store, useStore } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import { localAudioUrls } from "@/lib/audio/local-audio-playlist";
import { getPlaybackChannel } from "@/lib/collections/playback-sessions";
import { getDjDeckModule } from "@/lib/dj-deck";
import type { DeckId } from "@/lib/dj-deck";
import { loadBestVersion } from "@/lib/found-songs/find-versions";
import { useDjMediaDeck } from "@/lib/hooks/use-dj-state";
import { isDeviceInputMetadata } from "@/lib/platform-types";

import {
  getPlaybackChannelRuntime,
  usePlaybackChannelRuntimeView,
} from "./playback-runtime-store";
import { announceSong, isAnswer, SONG_TROUBLE_MS } from "./song-question-store";

type SongOnDeck =
  | { readonly phase: "searching"; readonly attempt: AbortController }
  | { readonly phase: "trouble"; readonly text: string }
  | {
      readonly phase: "loaded";
      /** What was on the deck before. */
      readonly before: Radio | null;
      readonly radio: Radio;
    };

type Placed = { readonly song: RecognizedSong; readonly state: SongOnDeck };

/** What became of an answer, by the deck whose question it was. */
const placedSongs = new Store<Readonly<Record<DeckId, Placed | undefined>>>({
  "deck-a": undefined,
  "deck-b": undefined,
});

const put = (from: DeckId, placed: Placed | undefined) =>
  placedSongs.setState((all) => ({ ...all, [from]: placed }));

export const otherDeck = (deckId: DeckId): DeckId =>
  deckId === "deck-a" ? "deck-b" : "deck-a";

export const deckName = (deckId: DeckId) =>
  deckId === "deck-a" ? "Deck A" : "Deck B";

/** Every load gets its own id, while a stream's address can change under it. */
const idOf = (radio: Radio | null) =>
  radio ? String(radio.id ?? radio.name) : null;
const isSame = (one: Radio | null, other: Radio | null) =>
  idOf(one) === idOf(other);

/** A microphone and files from this device wouldn't come back with Undo. */
const canComeBack = (radio: Radio | null) =>
  !isDeviceInputMetadata(radio?.platformMetadata) &&
  localAudioUrls(radio).length === 0;

const radioOn = (deckId: DeckId) =>
  getPlaybackChannel("dj", deckId)?.radio ?? null;

const isFree = (deckId: DeckId) => {
  const { isLoading, isPlaying } = getPlaybackChannelRuntime(deckId);
  return !(isPlaying || isLoading) && canComeBack(radioOn(deckId));
};

/** What the answer on `from` says about the other deck, and what one press does there. */
export function useSongOnDeck(
  from: DeckId,
  song: RecognizedSong | null
): {
  action: "load" | "stop" | "undo" | null;
  note?: string;
  trouble?: string | null;
} {
  const target = otherDeck(from);
  const { radio } = useDjMediaDeck(target);
  const { isLoading, isPlaying } = usePlaybackChannelRuntimeView(target);
  const placed = useStore(placedSongs, (all) => all[from]);
  const state = song && placed?.song === song ? placed.state : null;
  if (state?.phase === "searching") {
    return { action: "stop", note: "Looking for it…" };
  }
  const isBusy = isPlaying || isLoading;
  if (state?.phase === "loaded" && !isBusy && isSame(radio, state.radio)) {
    return { action: "undo", note: `Waiting on ${deckName(target)}` };
  }
  return {
    action: song && !isBusy && canComeBack(radio) ? "load" : null,
    trouble: state?.phase === "trouble" ? state.text : null,
  };
}

/** Stops looking for the answer on `from`. */
export function stopSongForDeck(from: DeckId): void {
  const state = placedSongs.state[from]?.state;
  if (state?.phase === "searching") {
    state.attempt.abort();
    put(from, undefined);
  }
}

/**
 * Puts the best version of `song` on the deck beside `from`, paused. A deck that plays, or that got
 * something else in the meantime, stays as it is.
 */
export async function loadSongOnDeck(
  from: DeckId,
  song: RecognizedSong
): Promise<void> {
  stopSongForDeck(from);
  const target = otherDeck(from);
  if (!isFree(target)) {
    return;
  }
  const before = radioOn(target);
  const attempt = new AbortController();
  const show = (state: SongOnDeck, spoken: string): Placed => {
    const placed = { song, state };
    put(from, placed);
    announceSong(spoken);
    return placed;
  };
  const showTrouble = (text: string) => {
    const placed = show({ phase: "trouble", text }, text);
    setTimeout(() => {
      if (placedSongs.state[from] === placed) {
        put(from, undefined);
      }
    }, SONG_TROUBLE_MS);
  };
  show({ attempt, phase: "searching" }, "Looking for it");
  try {
    const radio = await loadBestVersion(song, attempt.signal);
    if (!isAnswer(from, song)) {
      // Nobody would see what came to the deck, nor could undo it.
      put(from, undefined);
      return;
    }
    if (!radio) {
      showTrouble("Not found here. It's in Found songs.");
      return;
    }
    if (!(isFree(target) && isSame(radioOn(target), before))) {
      showTrouble(`${deckName(target)} is in use now. It's in Found songs.`);
      return;
    }
    await getDjDeckModule()
      .deck(target)
      .load({ autoPlay: false, radio, type: "track" });
    if (!isSame(radioOn(target), radio)) {
      showTrouble("Couldn't load it. It's in Found songs.");
      return;
    }
    show({ before, phase: "loaded", radio }, `Waiting on ${deckName(target)}`);
  } catch {
    if (!attempt.signal.aborted) {
      showTrouble("Couldn't look for it. Try again in a bit.");
    }
  }
}

/** Brings back what was on the deck before, while the song still waits there. */
export async function undoSongOnDeck(from: DeckId): Promise<void> {
  const target = otherDeck(from);
  const state = placedSongs.state[from]?.state;
  if (
    state?.phase !== "loaded" ||
    !isFree(target) ||
    !isSame(radioOn(target), state.radio)
  ) {
    return;
  }
  await getDjDeckModule()
    .deck(target)
    .load({ autoPlay: false, radio: state.before, type: "track" });
  if (isSame(radioOn(target), state.before)) {
    put(from, undefined);
    announceSong(`${deckName(target)} is as it was`);
  }
}
