import { captureError } from "@avoid.quest/error";
import {
  createCollection,
  localStorageCollectionOptions,
} from "@tanstack/react-db";
import { z } from "zod";

import { generateId } from "../types";
import { createMemoryFallbackStorage } from "./memory-fallback-storage";

const FOUND_SONGS_STORAGE_KEY = "radio-found-songs";
/** The oldest make room for new ones. */
const MAX_FOUND_SONGS = 300;
/** Asked again within this time on the same station, it is the same play of the song. */
const ONE_SHOW_MS = 3 * 60 * 60 * 1000;

const foundSongSchema = z.object({
  artist: z.string().optional(),
  artworkUrl: z.string().optional(),
  foundAt: z.number(),
  id: z.string(),
  /** Where it played, by name. */
  station: z.string(),
  title: z.string(),
});

export type FoundSong = z.infer<typeof foundSongSchema>;

const foundSongsStorage = createMemoryFallbackStorage();

const foundSongsCollectionOptions = localStorageCollectionOptions({
  // Keep rows resident: the app reads `.state` outside live queries, and
  // TanStack DB reclaims unsubscribed collections after `gcTime` otherwise.
  gcTime: 0,
  getKey: (item) => item.id,
  id: "found-songs",
  schema: foundSongSchema,
  startSync: true,
  storage: foundSongsStorage.storage,
  storageEventApi: foundSongsStorage.storageEventApi,
  storageKey: FOUND_SONGS_STORAGE_KEY,
});
// TanStack's metadata callback reads window.localStorage again on every write.
// This collection always uses our custom adapter, even when storage is blocked.
foundSongsCollectionOptions.sync.getSyncMetadata = () => ({
  storageKey: FOUND_SONGS_STORAGE_KEY,
  storageType: "custom",
});

export const foundSongsCollection = createCollection(
  foundSongsCollectionOptions
);

/** Newest first, without what no longer reads as a song. */
export function getFoundSongs(): FoundSong[] {
  return [...foundSongsCollection.state.values()]
    .flatMap((stored) => foundSongSchema.safeParse(stored).data ?? [])
    .sort((a, b) => b.foundAt - a.foundAt);
}

/** Keeps a song that was found on `station`, once per show. */
export function keepSong(
  { artist, artworkUrl, title }: Omit<FoundSong, "foundAt" | "id" | "station">,
  station: string
): void {
  const foundAt = Date.now();
  const kept = getFoundSongs();
  const isKept = kept.some(
    (song) =>
      song.station === station &&
      song.title === title &&
      song.artist === artist &&
      foundAt - song.foundAt < ONE_SHOW_MS
  );
  if (isKept) {
    return;
  }
  const song = {
    artist,
    artworkUrl,
    foundAt,
    id: generateId(),
    station,
    title,
  };
  foundSongsStorage
    .persistOrKeepInMemory(
      () => foundSongsCollection.insert(song).isPersisted.promise,
      "found-songs"
    )
    .then(async () => {
      const oldest = kept.slice(MAX_FOUND_SONGS - 1).map(({ id }) => id);
      if (oldest.length > 0) {
        await foundSongsCollection.delete(oldest).isPersisted.promise;
      }
    })
    .catch((error: unknown) =>
      captureError(error, { operation: "keepFoundSong", surface: "ui" })
    );
}
