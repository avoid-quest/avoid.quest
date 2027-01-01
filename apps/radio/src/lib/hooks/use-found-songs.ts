import {
  foundSongsCollection,
  getFoundSongs,
} from "@/lib/collections/found-songs";
import type { FoundSong } from "@/lib/collections/found-songs";

import { createCollectionSelector } from "./collection-selector";

const useSongRows = createCollectionSelector(foundSongsCollection);

export const useFoundSongs = (): FoundSong[] => useSongRows(getFoundSongs);
