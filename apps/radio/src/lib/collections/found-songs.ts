import {
  createCollection,
  localStorageCollectionOptions,
} from "@tanstack/react-db";
import { z } from "zod";

import { reportFailureOf } from "@/lib/report-failure";

import { generateId } from "../types";
import { createMemoryFallbackStorage } from "./memory-fallback-storage";

const FOUND_SONGS_STORAGE_KEY = "radio-found-songs";
const MAX_FOUND_SONGS = 300;
const ONE_SHOW_MS = 3 * 60 * 60 * 1000;

const foundSongSchema = z.object({
  artist: z.string().optional(),
  artworkUrl: z.string().optional(),
  foundAt: z.number(),
  id: z.string(),
  originalTitle: z.string().optional(),
  station: z.string(),
  title: z.string(),
});

export type FoundSong = z.infer<typeof foundSongSchema>;

const getSongKey = (song: FoundSong) => song.id;
const foundSongsStorage = createMemoryFallbackStorage(getSongKey);

const foundSongsCollectionOptions = localStorageCollectionOptions({
  gcTime: 0,
  getKey: getSongKey,
  id: "found-songs",
  schema: foundSongSchema,
  startSync: true,
  storage: foundSongsStorage.rows,
  storageEventApi: foundSongsStorage.storageEventApi,
  storageKey: FOUND_SONGS_STORAGE_KEY,
});
foundSongsCollectionOptions.sync.getSyncMetadata = () => ({
  storageKey: FOUND_SONGS_STORAGE_KEY,
  storageType: "custom",
});

export const foundSongsCollection = createCollection(
  foundSongsCollectionOptions
);

export function getFoundSongs(
  songs: ReadonlyMap<string, FoundSong> = foundSongsCollection.state
): FoundSong[] {
  return [...songs.values()]
    .flatMap((stored) => foundSongSchema.safeParse(stored).data ?? [])
    .toSorted((a, b) => b.foundAt - a.foundAt);
}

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
    .catch(reportFailureOf("keepFoundSong"));
}

export function removeSong(id: string): void {
  if (foundSongsCollection.state.has(id)) {
    foundSongsCollection
      .delete(id)
      .when("settled")
      .catch(reportFailureOf("removeFoundSong"));
  }
}

export function putSongBack(song: FoundSong): void {
  if (!foundSongsCollection.state.has(song.id)) {
    foundSongsStorage
      .persistOrKeepInMemory(
        () => foundSongsCollection.insert(song).when("settled"),
        "found-songs"
      )
      .catch(reportFailureOf("putFoundSongBack"));
  }
}

export const readFoundSongs = (raw: unknown): FoundSong[] =>
  Array.isArray(raw)
    ? raw.flatMap((song) => foundSongSchema.safeParse(song).data ?? [])
    : [];

export function newSongsIn(imported: readonly FoundSong[]): FoundSong[] {
  const ids = new Set(getFoundSongs().map(({ id }) => id));
  return imported.filter(({ id }) => !ids.has(id) && ids.add(id));
}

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
