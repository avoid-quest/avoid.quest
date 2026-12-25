import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";

import type { RecognizedSong } from "@avoid.quest/media/recognize";

import type { Radio } from "@/lib/audio";
import * as foundSongs from "@/lib/collections/found-songs";
import * as recognize from "@/lib/recognize/identify-sound";

import { askSong, SONG_LASTS_MS, songOnAir } from "./song-question-store";

const song: RecognizedSong = {
  artist: "The Lab",
  artworkUrl: "https://song.example/cover.jpg",
  provider: "shazam",
  title: "A Song of the Night",
};
// Other tests share the process, so all of it is taken back.
let spies: { mockRestore: () => void }[] = [];
beforeEach(() => {
  spies = [
    spyOn(recognize, "identifySound").mockResolvedValue(song),
    spyOn(foundSongs, "keepSong").mockReturnValue(undefined),
  ];
});
afterEach(() => {
  jest.useRealTimers();
  for (const spy of spies) {
    spy.mockRestore();
  }
});

test("an identified song is on air at its station, for as long as songs last", async () => {
  jest.useFakeTimers();
  const radio: Radio = { name: "One", streamUrl: "https://radio.example/one" };
  expect(songOnAir(radio)).toBeUndefined();
  await askSong("single", radio, "sound");
  expect(songOnAir(radio)).toEqual({
    artist: "The Lab",
    images: [{ url: "https://song.example/cover.jpg" }],
    title: "A Song of the Night",
  });
  expect(
    songOnAir({ name: "Two", streamUrl: "https://radio.example/two" })
  ).toBeUndefined();
  jest.advanceTimersByTime(SONG_LASTS_MS);
  expect(songOnAir(radio)).toBeUndefined();
});
