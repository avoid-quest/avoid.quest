import { afterEach, describe, expect, jest, mock, test } from "bun:test";
import { existsSync } from "node:fs";

import { JSDOM } from "jsdom";

import type { Radio } from "@/lib/audio";
import { radios } from "@/lib/const";
import type { OnAir } from "@/lib/metadata/display";

import { shownOf, whenPictured } from "./shown";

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

describe("a show and its picture", () => {
  const { Image } = globalThis;
  const { window } = new JSDOM("");
  const night = {
    images: [{ url: "https://radio.example/night.jpg" }],
    title: "Night",
  };
  /** The picture that is asked for, and what the lock screen is told. */
  const wait = (now: OnAir | null) => {
    const picture = window.document.createElement("img");
    Reflect.set(globalThis, "Image", function image() {
      return picture;
    });
    const tell = mock((_now: OnAir | null) => undefined);
    return { picture, stop: whenPictured(station, now, tell), tell };
  };
  afterEach(() => {
    globalThis.Image = Image;
    jest.useRealTimers();
  });

  test("come together", () => {
    const { picture, tell } = wait(night);
    expect(picture.src).toBe("https://radio.example/night.jpg");
    expect(tell).not.toHaveBeenCalled();
    picture.dispatchEvent(new window.Event("load"));
    expect(tell.mock.calls).toEqual([[night]]);
  });

  test("go apart when the picture can't be had, for the logo", () => {
    jest.useFakeTimers();
    const { picture, tell } = wait(night);
    picture.dispatchEvent(new window.Event("error"));
    jest.advanceTimersByTime(9000);
    expect(tell.mock.calls).toEqual([[{ images: [], title: "Night" }]]);
  });

  test("wait for nobody longer than 5 seconds", () => {
    jest.useFakeTimers();
    const { tell } = wait(night);
    jest.advanceTimersByTime(4999);
    expect(tell).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(tell.mock.calls).toEqual([[night]]);
  });

  test("are forgotten once something else is on", () => {
    jest.useFakeTimers();
    const { picture, stop, tell } = wait(night);
    stop();
    picture.dispatchEvent(new window.Event("load"));
    expect(tell).not.toHaveBeenCalled();
    jest.advanceTimersByTime(9000);
    expect(tell).not.toHaveBeenCalled();
  });

  test("without a picture it comes at once", () => {
    expect(wait(null).tell.mock.calls).toEqual([[null]]);
    const plain = { images: [], title: "Night" };
    expect(wait(plain).tell.mock.calls).toEqual([[plain]]);
  });
});
