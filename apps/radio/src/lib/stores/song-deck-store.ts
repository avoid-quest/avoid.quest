import type { RecognizedSong } from "@avoid.quest/media/recognize";
import { Store, useStore } from "@tanstack/react-store";
import { useEffect, useLayoutEffect } from "react";

import { AudioManager } from "@/lib/audio";
import type { Radio } from "@/lib/audio";
import { localAudioUrls } from "@/lib/audio/local-audio-playlist";
import { getPlaybackChannel } from "@/lib/collections/playback-sessions";
import { getDjDeckModule } from "@/lib/dj-deck";
import type { DeckId } from "@/lib/dj-deck";
import { djOnPlayer } from "@/lib/dj-on-player/current";
import { loadBestVersion } from "@/lib/found-songs/find-versions";
import { useDjMediaDeck } from "@/lib/hooks/use-dj-state";
import { isDeviceInputMetadata } from "@/lib/platform-types";

import {
  arrivingRadio,
  isSameSource,
  showArrivalOn,
  useArrival,
} from "./deck-arrival-store";
import {
  getPlaybackChannelRuntime,
  usePlaybackChannelRuntimeView,
} from "./playback-runtime-store";
import type { ChannelRuntimeState } from "./playback-runtime-store";
import { announceSong, SONG_TROUBLE_MS } from "./song-question-store";

/** Nobody hears less than this, 60 dB down. */
const SILENCE = 0.001;
/** An echo is over when nothing was heard for so long: between two of its beats it is quiet, too. */
export const SILENCE_MS = 1000;

/** What a song is called, whichever version of it plays. */
type SongNames = Pick<RecognizedSong, "artist" | "artworkUrl" | "title">;

/** What became of a song for a deck. */
export type SongResult = "loaded" | "refused" | "stopped";

type DeckSong = {
  readonly attempt: AbortController;
  /** What the deck had and can have back, from when the song takes its place. */
  readonly before?: Radio | null;
  readonly isFound: boolean;
  /** Only its names, until it is found. */
  readonly radio: Radio;
  readonly song: SongNames;
  readonly trouble?: string;
};

/** The last song that was sent to each deck: on its way, next, or there. */
const deckSongs = new Store<Readonly<Partial<Record<DeckId, DeckSong>>>>({});

const put = (deckId: DeckId, song: DeckSong | undefined) =>
  deckSongs.setState((all) => ({ ...all, [deckId]: song }));

export const otherDeck = (deckId: DeckId): DeckId =>
  deckId === "deck-a" ? "deck-b" : "deck-a";

export const deckName = (deckId: DeckId) =>
  deckId === "deck-a" ? "Deck A" : "Deck B";

const isSameSong = (one: SongNames, other: SongNames) =>
  one.title === other.title && one.artist === other.artist;

const radioOn = (deckId: DeckId) =>
  getPlaybackChannel("dj", deckId)?.radio ?? null;

const isInUse = ({ isLoading, isPlaying }: ChannelRuntimeState) =>
  isPlaying || isLoading;

/** A microphone and files from this device wouldn't come back with Undo. */
const canComeBack = (radio: Radio | null) =>
  !isDeviceInputMetadata(radio?.platformMetadata) &&
  localAudioUrls(radio).length === 0;

/** Nothing is heard there, and nothing would be lost. Without a sound, DJ isn't open. */
const isFree = (deckId: DeckId) => {
  const radio = radioOn(deckId);
  const runtime = getPlaybackChannelRuntime(deckId);
  return (
    !isInUse(runtime) &&
    canComeBack(radio) &&
    (radio === null || runtime.soundId !== null)
  );
};

/** Shows a version under the names and the cover that were found, so that nothing changes when it is there. */
function withSong(radio: Radio, song: SongNames): Radio {
  const artwork = song.artworkUrl ?? radio.logoUrl;
  return {
    ...radio,
    logoUrl: artwork,
    name: song.title,
    platformMetadata: {
      ...radio.platformMetadata,
      ...(song.artist ? { artist: song.artist } : {}),
      artwork,
      name: song.title,
    } as Radio["platformMetadata"],
  };
}

function takeOff(deckId: DeckId): void {
  deckSongs.state[deckId]?.attempt.abort();
  put(deckId, undefined);
}

function showTrouble(deckId: DeckId, song: DeckSong, trouble: string): void {
  const failed = { ...song, trouble };
  put(deckId, failed);
  announceSong(trouble);
  setTimeout(() => {
    if (deckSongs.state[deckId] === failed) {
      put(deckId, undefined);
    }
  }, SONG_TROUBLE_MS);
}

/**
 * Sends a song to a deck, where it waits, paused. While something is heard there, it is next. The
 * newest one takes the place of the one before.
 */
export async function sendSong(
  deckId: DeckId,
  song: SongNames,
  find: (signal: AbortSignal) => Promise<Radio | null>,
  /** What the deck says when there is none. */
  nothing = "Not found here. It's in Found songs."
): Promise<SongResult> {
  takeOff(deckId);
  const before = radioOn(deckId);
  const wasFree = isFree(deckId);
  const attempt = new AbortController();
  const { signal } = attempt;
  const sent: DeckSong = {
    attempt,
    isFound: false,
    radio: arrivingRadio({
      artist: song.artist,
      artwork: song.artworkUrl,
      title: song.title,
    }),
    song,
  };
  const end = wasFree
    ? showArrivalOn(deckId)(sent.radio, () => takeOff(deckId))
    : () => undefined;
  signal.addEventListener("abort", end);
  put(deckId, sent);
  announceSong(wasFree ? "Looking for it" : `Next on ${deckName(deckId)}`);
  // Whoever waits for it hears of a stop at once, however long the search takes to end.
  const stopped = new Promise<undefined>((resolve) => {
    signal.addEventListener("abort", () => resolve(undefined));
  });
  const found = await Promise.race([find(signal), stopped]).catch(
    () => undefined
  );
  if (signal.aborted) {
    return "stopped";
  }
  if (found) {
    put(deckId, { ...sent, isFound: true, radio: withSong(found, song) });
    // An empty deck takes it by itself, and one that was used since keeps what it has.
    if (
      before &&
      wasFree &&
      isFree(deckId) &&
      isSameSource(radioOn(deckId), before)
    ) {
      await loadNextSong(deckId);
    }
  } else {
    showTrouble(
      deckId,
      sent,
      found === null ? nothing : "Couldn't look for it. Try again in a bit."
    );
  }
  end();
  return found ? "loaded" : "refused";
}

type Search = {
  readonly attempt: AbortController;
  readonly radio: Promise<Radio | null>;
};

/** The best version of each answer. One that was found stays, so that a second press is quick, too. */
const searches = new WeakMap<RecognizedSong, Search>();

function searchFor(song: RecognizedSong): Search {
  const running = searches.get(song);
  if (running) {
    return running;
  }
  const attempt = new AbortController();
  const search = { attempt, radio: loadBestVersion(song, attempt.signal) };
  const forget = () => {
    if (searches.get(song) === search) {
      searches.delete(song);
    }
  };
  attempt.signal.addEventListener("abort", forget);
  search.radio.then((found) => {
    if (found) {
      attempt.signal.removeEventListener("abort", forget);
    } else {
      forget();
    }
  }, forget);
  searches.set(song, search);
  return search;
}

/** Sends the answer on `from` to the deck beside it. */
export function sendAnswer(from: DeckId, song: RecognizedSong): void {
  void sendSong(otherDeck(from), song, (signal) => {
    const { attempt, radio } = searchFor(song);
    signal.addEventListener("abort", () => attempt.abort());
    return radio;
  });
}

/** Puts the song that is next on its deck, paused. */
export async function loadNextSong(deckId: DeckId): Promise<void> {
  const next = deckSongs.state[deckId];
  if (
    !next?.isFound ||
    next.before !== undefined ||
    isInUse(getPlaybackChannelRuntime(deckId))
  ) {
    return;
  }
  const before = radioOn(deckId);
  const isOther = canComeBack(before) && !isSameSource(before, next.radio);
  const landed = { ...next, before: isOther ? before : null };
  put(deckId, landed);
  await getDjDeckModule()
    .deck(deckId)
    .load({ autoPlay: false, radio: next.radio, type: "track" });
  if (deckSongs.state[deckId] !== landed) {
    return;
  }
  if (isSameSource(radioOn(deckId), next.radio)) {
    announceSong(`${next.song.title} waits on ${deckName(deckId)}`);
  } else {
    // The deck says why itself.
    put(deckId, undefined);
  }
}

/** Takes the song off the deck again, which has what it had before. */
export async function undoSong(deckId: DeckId): Promise<void> {
  const song = deckSongs.state[deckId];
  takeOff(deckId);
  if (
    song?.before === undefined ||
    isInUse(getPlaybackChannelRuntime(deckId)) ||
    !isSameSource(radioOn(deckId), song.radio)
  ) {
    return;
  }
  await getDjDeckModule()
    .deck(deckId)
    .load({ autoPlay: false, radio: song.before, type: "track" });
  announceSong(`${deckName(deckId)} is as it was`);
}

type DeckSongView = {
  /** What comes back with Undo, while the song waits there. */
  before?: Radio | null;
  /** Whether the song that is next can go there now. */
  canLoad?: boolean;
  /** The song, while the deck still has something else. */
  next?: Radio | undefined;
  /** What was sent there, unless the deck was used since. */
  song?: SongNames;
  trouble?: string | undefined;
};

/** What a deck shows of the song that was sent to it. */
export function useDeckSong(deckId: DeckId): DeckSongView {
  const sent = useStore(deckSongs, (all) => all[deckId]);
  const { radio } = useDjMediaDeck(deckId);
  const runtime = usePlaybackChannelRuntimeView(deckId);
  // A free deck shows it as if it were there.
  const isArriving = useArrival(deckId) !== null;
  if (!sent) {
    return {};
  }
  const { before, isFound, song, trouble } = sent;
  const next = isArriving ? undefined : sent.radio;
  if (before === undefined) {
    return { canLoad: isFound && !isInUse(runtime), next, song, trouble };
  }
  if (isSameSource(radio, sent.radio)) {
    return { before, song };
  }
  return isSameSource(radio, before) ? { next, song } : {};
}

/** The same for the deck itself, which takes the song once it has nothing of its own left to play. */
export function useNextSong(deckId: DeckId): DeckSongView {
  const sent = useDeckSong(deckId);
  const { radio } = useDjMediaDeck(deckId);
  const { hasEnded, isPlaying, soundId } =
    usePlaybackChannelRuntimeView(deckId);
  const isDue =
    sent.canLoad && (radio === null || (hasEnded && canComeBack(radio)));
  const ringing = radio === null ? null : soundId;
  // Before an empty deck is drawn. What rings on in the effects of another is heard, and ends first.
  useLayoutEffect(() => {
    if (!isDue) {
      return;
    }
    const goOn = () => {
      void loadNextSong(deckId);
    };
    // On kit's player what rings on isn't cut off by what comes next.
    if (ringing === null || djOnPlayer.player) {
      goOn();
      return;
    }
    let silence = setTimeout(goOn, SILENCE_MS);
    const stop = AudioManager.getInstance().subscribeMeter(
      ringing,
      ({ leftPeak, rightPeak }) => {
        if (Math.max(leftPeak, rightPeak) >= SILENCE) {
          clearTimeout(silence);
          silence = setTimeout(goOn, SILENCE_MS);
        }
      }
    );
    return () => {
      clearTimeout(silence);
      stop();
    };
  }, [deckId, isDue, ringing]);
  // Once it plays there, there is nothing to undo.
  useEffect(() => {
    if (isPlaying && deckSongs.state[deckId]?.before !== undefined) {
      put(deckId, undefined);
    }
  }, [deckId, isPlaying]);
  return sent;
}

/** Whether the answer on `from` is on the deck beside it, or on its way there. */
export function useAnswerOnDeck(
  from: DeckId,
  song: RecognizedSong | null
): {
  isSent: boolean;
  note?: string | undefined;
  trouble?: string | undefined;
} {
  const target = otherDeck(from);
  const { next, song: sent, trouble } = useDeckSong(target);
  const isArriving = useArrival(target) !== null;

  // It is looked for before anybody asks, without a word, so that one press is quick.
  useEffect(() => {
    if (!song) {
      return;
    }
    const { attempt } = searchFor(song);
    return () => {
      if (deckSongs.state[target]?.song !== song) {
        attempt.abort();
      }
    };
  }, [song, target]);

  if (!(song && sent && isSameSong(song, sent))) {
    return { isSent: false };
  }
  if (isArriving) {
    return { isSent: true, note: "Looking for it…" };
  }
  return { isSent: !trouble, note: next && "Next", trouble };
}
