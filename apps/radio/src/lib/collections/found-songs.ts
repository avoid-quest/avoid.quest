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
  /** The title in its own script, where `title` is a translation. Uploads carry this one. */
  originalTitle: z.string().optional(),
  /** Where it played, by name. */
  station: z.string(),
  title: z.string(),
});

export type FoundSong = z.infer<typeof foundSongSchema>;

const getSongKey = (song: FoundSong) => song.id;
const foundSongsStorage = createMemoryFallbackStorage(getSongKey);

const foundSongsCollectionOptions = localStorageCollectionOptions({
  // Keep rows resident: the app reads `.state` outside live queries, and
  // TanStack DB reclaims unsubscribed collections after `gcTime` otherwise.
  gcTime: 0,
  getKey: getSongKey,
  id: "found-songs",
  schema: foundSongSchema,
  startSync: true,
  storage: foundSongsStorage.rows,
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
export function getFoundSongs(
  songs: ReadonlyMap<string, FoundSong> = foundSongsCollection.state
): FoundSong[] {
  return [...songs.values()]
    .flatMap((stored) => foundSongSchema.safeParse(stored).data ?? [])
    .toSorted((a, b) => b.foundAt - a.foundAt);
}

/** Keeps a song that was found on `station`, once per show. */
export function keepSong(
  {
    artist,
    artworkUrl,
    originalTitle,
    title,
  }: Omit<FoundSong, "foundAt" | "id" | "station">,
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
    originalTitle,
    station,
    title,
  };
  foundSongsStorage
    .persistOrKeepInMemory(
      () => foundSongsCollection.insert(song).when("settled"),
      "found-songs"
    )
    .then(async () => {
      const oldest = kept.slice(MAX_FOUND_SONGS - 1).map(({ id }) => id);
      if (oldest.length > 0) {
        await foundSongsCollection.delete(oldest).when("settled");
      }
    })
    .catch((error: unknown) =>
      captureError(error, { operation: "keepFoundSong", surface: "ui" })
    );
}

export function removeSong(id: string): void {
  if (foundSongsCollection.state.has(id)) {
    foundSongsCollection
      .delete(id)
      .when("settled")
      .catch((error: unknown) =>
        captureError(error, { operation: "removeFoundSong", surface: "ui" })
      );
  }
}

/** Undoes `removeSong`: the song is back in its place. */
export function putSongBack(song: FoundSong): void {
  if (!foundSongsCollection.state.has(song.id)) {
    foundSongsStorage
      .persistOrKeepInMemory(
        () => foundSongsCollection.insert(song).when("settled"),
        "found-songs"
      )
      .catch((error: unknown) =>
        captureError(error, { operation: "putFoundSongBack", surface: "ui" })
      );
  }
}

/** The songs in a backup, without what doesn't read as one. */
export const readFoundSongs = (raw: unknown): FoundSong[] =>
  Array.isArray(raw)
    ? raw.flatMap((song) => foundSongSchema.safeParse(song).data ?? [])
    : [];

/** Which of a backup's songs aren't kept here. */
export function newSongsIn(imported: readonly FoundSong[]): FoundSong[] {
  const ids = new Set(getFoundSongs().map(({ id }) => id));
  return imported.filter(({ id }) => !ids.has(id) && ids.add(id));
}

/**
 * Adds a backup's songs, or takes them instead of the ones kept here. For use inside a transaction,
 * so that an import happens whole or not at all.
 */
export function importFoundSongs(
  imported: readonly FoundSong[],
  mode: "merge" | "replace"
): void {
  const kept = getFoundSongs();
  const added = newSongsIn(imported);
  const importedIds = new Set(imported.map(({ id }) => id));
  const stay = new Set(
    [
      ...(mode === "merge"
        ? kept
        : kept.filter(({ id }) => importedIds.has(id))),
      ...added,
    ]
      .toSorted((a, b) => b.foundAt - a.foundAt)
      .slice(0, MAX_FOUND_SONGS)
      .map(({ id }) => id)
  );
  const gone = kept.filter(({ id }) => !stay.has(id)).map(({ id }) => id);
  const fresh = added.filter(({ id }) => stay.has(id));
  if (gone.length > 0) {
    foundSongsCollection.delete(gone);
  }
  if (fresh.length > 0) {
    foundSongsCollection.insert(fresh);
  }
}
