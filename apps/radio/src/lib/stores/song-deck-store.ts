import type { RecognizedSong } from "@avoid.quest/media/recognize";
import { Store, useStore } from "@tanstack/react-store";
import { useEffect } from "react";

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
  | {
      readonly phase: "searching";
      /** What was on the deck before. */
      readonly before: Radio | null;
    }
  | { readonly phase: "trouble"; readonly text: string }
  | {
      readonly phase: "loaded";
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

type Search = {
  readonly attempt: AbortController;
  /** Whether its answer is there, and costs nothing more. */
  isDone: boolean;
  readonly radio: Promise<Radio | null>;
  readonly song: RecognizedSong;
};

/** What is being looked for, or was found, by the deck whose answer it is. */
const searches: Partial<Record<DeckId, Search>> = {};
/** Each is looked for once before anybody asks, so that it never costs more than the one press. */
const lookedAhead = new WeakSet<RecognizedSong>();

function endSearch(from: DeckId): void {
  searches[from]?.attempt.abort();
  delete searches[from];
}

/** Joins the search that runs for `song` already, or takes what it found. */
function searchFor(from: DeckId, song: RecognizedSong): Search {
  const running = searches[from];
  if (running?.song === song) {
    return running;
  }
  endSearch(from);
  const attempt = new AbortController();
  const search: Search = {
    attempt,
    isDone: false,
    radio: loadBestVersion(song, attempt.signal).finally(() => {
      search.isDone = true;
    }),
    song,
  };
  search.radio.catch(() => {
    // The next press looks again.
    if (searches[from] === search) {
      delete searches[from];
    }
  });
  searches[from] = search;
  return search;
}

const searchingFor = (from: DeckId, song: RecognizedSong | null) => {
  const placed = placedSongs.state[from];
  return placed?.song === song && placed?.state.phase === "searching";
};

/**
 * Looks for the answer on `from` before it is asked for, while the other deck could take it.
 * Without a sound, and without a word. Returns what ends it.
 */
function lookAhead(from: DeckId, song: RecognizedSong): () => void {
  if (!lookedAhead.has(song)) {
    lookedAhead.add(song);
    searchFor(from, song);
  }
  return () => {
    // What it found already stays, and so does what a press waits for.
    if (!(searches[from]?.isDone || searchingFor(from, song))) {
      endSearch(from);
    }
  };
}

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
  const isOpen = !(isPlaying || isLoading) && canComeBack(radio);

  useEffect(
    () => (song && isOpen ? lookAhead(from, song) : undefined),
    [from, isOpen, song]
  );
  // The answer is gone, or nobody looks at it any more.
  useEffect(() => () => stopSongForDeck(from), [from, song]);

  if (state?.phase === "searching") {
    return { action: "stop", note: "Looking for it…" };
  }
  if (state?.phase === "loaded" && isOpen && isSame(radio, state.radio)) {
    return { action: "undo", note: `Waiting on ${deckName(target)}` };
  }
  return {
    action: song && isOpen ? "load" : null,
    trouble: state?.phase === "trouble" ? state.text : null,
  };
}

/** The song that is on its way to a deck, and what stops it. */
export function useArrivingSong(
  deckId: DeckId
): { radio: Radio; stop: () => void } | null {
  const from = otherDeck(deckId);
  const placed = useStore(placedSongs, (all) => all[from]);
  const { radio } = useDjMediaDeck(deckId);
  const { isLoading, isPlaying } = usePlaybackChannelRuntimeView(deckId);
  if (
    placed?.state.phase !== "searching" ||
    // The deck plays, or has something else now, and that is what it shows.
    isPlaying ||
    isLoading ||
    !isSame(radio, placed.state.before)
  ) {
    return null;
  }
  const { song } = placed;
  return {
    radio: withSong(
      { id: "arriving-song", name: song.title, streamUrl: "" },
      song
    ),
    stop: () => stopSongForDeck(from),
  };
}

/** Shows a version under the names and the cover that were found, so that nothing changes when it is there. */
function withSong(radio: Radio, song: RecognizedSong): Radio {
  const artwork = song.artworkUrl ?? radio.logoUrl;
  return {
    ...radio,
    logoUrl: artwork,
    name: song.title,
    platformMetadata: {
      itemType: "track",
      platform: "bandcamp",
      url: "",
      ...radio.platformMetadata,
      ...(song.artist ? { artist: song.artist } : {}),
      artwork,
      name: song.title,
    } as Radio["platformMetadata"],
  };
}

/** Stops looking for the answer on `from`. */
export function stopSongForDeck(from: DeckId): void {
  endSearch(from);
  if (placedSongs.state[from]?.state.phase === "searching") {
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
  const target = otherDeck(from);
  if (!isFree(target)) {
    return;
  }
  const before = radioOn(target);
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
  const { attempt, radio: found } = searchFor(from, song);
  show({ before, phase: "searching" }, "Looking for it");
  try {
    const version = await found;
    if (!isAnswer(from, song)) {
      // Nobody would see what came to the deck, nor could undo it.
      put(from, undefined);
      return;
    }
    if (!version) {
      // Another press looks again.
      endSearch(from);
      showTrouble("Not found here. It's in Found songs.");
      return;
    }
    if (!(isFree(target) && isSame(radioOn(target), before))) {
      showTrouble(`${deckName(target)} is in use now. It's in Found songs.`);
      return;
    }
    const radio = withSong(version, song);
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
      endSearch(from);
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
