import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";

import type { Radio } from "@/lib/audio";
import { radios } from "@/lib/const";
import type { OnAir } from "@/lib/metadata/display";

import { shownOf } from "./shown";

const station: Radio = {
  description: "Community radio",
  logoUrl: "https://radio.example/logo.png",
  name: "Station one",
  streamUrl: "https://radio.example/one",
};

const shown = (now: OnAir) => shownOf(station, { now, radio: station });

describe("the lock screen", () => {
  test("has the show, who plays it, the station and the show's picture", () => {
    expect(
      shown({
        artist: "Café",
        images: [
          { url: "https://radio.example/1600.jpg", width: 1600 },
          { url: "https://radio.example/800.jpg", width: 800 },
          { url: "https://radio.example/200.jpg", width: 200 },
        ],
        title: "“Ça va”",
      })
    ).toEqual({
      artist: "Cafe - Station one",
      // One alone: Safari would take the logo if that is larger.
      artwork: [{ src: "https://radio.example/800.jpg" }],
      title: '"Ca va"',
    });
  });

  test("has the station in the second line when nobody's name is known", () => {
    const lines = { artist: "Station one", title: "Night" };
    const artwork = [{ src: "https://radio.example/logo.png" }];
    expect(shown({ title: "Night" })).toEqual({ ...lines, artwork });
    // Some stations say the same twice.
    expect(shown({ artist: "night", title: "Night" })).toEqual({
      ...lines,
      artwork,
    });
  });

  test("has the station alone while nothing is known", () => {
    expect(shownOf(station, undefined)).toEqual({
      artist: "Community radio",
      artwork: [{ src: "https://radio.example/logo.png" }],
      title: "Station one",
    });
  });

  test("says nothing of a show on another station", () => {
    const radio = { name: "Two", streamUrl: "https://radio.example/two" };
    expect(shownOf(station, { now: { title: "Night" }, radio })).toEqual(
      shownOf(station, undefined)
    );
  });

  test("has every station of Radio's own on a square that is there", () => {
    const files = radios.map(
      (radio) => shownOf(radio, undefined).artwork?.[0]?.src
    );
    expect(files).toHaveLength(radios.length);
    for (const file of files) {
      expect(existsSync(`${import.meta.dir}/../../../public${file}`)).toBe(
        true
      );
    }
  });

  test("names the station where a title has no letter that every car can show", () => {
    expect(shown({ artist: "Jack", title: "نص الليل مع جاك" })).toMatchObject({
      artist: "Jack - Station one",
      title: "Station one",
    });
    expect(shown({ artist: "جاك", title: "Night" }).artist).toBe("Station one");
  });

  test("has a song with its album, by the track that plays", () => {
    const album = {
      name: "Album",
      platformMetadata: {
        artist: "Band",
        artwork: "https://radio.example/album.jpg",
        currentTrackIndex: 1,
        itemType: "album",
        platform: "bandcamp",
        tracks: [
          { name: "One", streamUrl: "https://radio.example/1.mp3" },
          { name: "Two", streamUrl: "https://radio.example/2.mp3" },
        ],
        url: "https://radio.example/album",
      },
      streamUrl: "https://radio.example/2.mp3",
    } satisfies Radio;
    expect(shownOf(album, undefined)).toEqual({
      artist: "Band - Album",
      artwork: [{ src: "https://radio.example/album.jpg" }],
      title: "Two",
    });
  });
});
