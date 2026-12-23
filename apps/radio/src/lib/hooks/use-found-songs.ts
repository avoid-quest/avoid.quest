import { useSyncExternalStore } from "react";

import {
  foundSongsCollection,
  getFoundSongs,
} from "@/lib/collections/found-songs";
import type { FoundSong } from "@/lib/collections/found-songs";

const NONE: FoundSong[] = [];
let songs: FoundSong[] | undefined;

const readSongs = () => (songs ??= getFoundSongs());

function subscribe(onChange: () => void) {
  // It may have changed while nobody looked.
  songs = undefined;
  // `false` stands for "I have them all": without it, nobody tells that one is taken out.
  const subscription = foundSongsCollection.subscribeChanges(
    () => {
      songs = undefined;
      onChange();
    },
    { includeInitialState: false }
  );
  return () => subscription.unsubscribe();
}

/** The kept songs, newest first. */
export const useFoundSongs = (): FoundSong[] =>
  useSyncExternalStore(subscribe, readSongs, () => NONE);
