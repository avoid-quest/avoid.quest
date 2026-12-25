import { describe, expect, test } from "bun:test";

import {
  availablePlatformItems,
  getDeckLibrarySourceIntent,
  PLATFORM_ITEMS,
} from "@/lib/dj-library-sources";

import { toDjBrowserRadio } from "./browser-model";

describe("DJ browser model", () => {
  test("keeps every existing source available in Other sources", () => {
    expect(PLATFORM_ITEMS.map(({ name }) => name)).toEqual([
      "Search all",
      "Radio Garden",
      "Radio shows",
      "Bandcamp",
      "SoundCloud",
      "Mixcloud",
      "YouTube",
      "Audio file",
      "Audio input",
      "Browser tab audio",
    ]);
  });

  test("offers another tab's audio only where a browser can share it", () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const offeredWith = (mediaDevices: object) => {
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { mediaDevices },
      });
      return availablePlatformItems().map(({ name }) => name);
    };
    try {
      const all = PLATFORM_ITEMS.map(({ name }) => name);
      expect(offeredWith({ getDisplayMedia: () => undefined })).toEqual(all);
      expect(offeredWith({})).toEqual(all.slice(0, -1));
    } finally {
      if (before) {
        Object.defineProperty(globalThis, "navigator", before);
      } else {
        Reflect.deleteProperty(globalThis, "navigator");
      }
    }
  });

  test("keeps the tab-sharing tile's id; the retired ones are not reused", () => {
    expect(
      PLATFORM_ITEMS.filter(
        ({ description }) =>
          description === "Share audio from another browser tab"
      ).map(({ id, name }) => [id, name])
    ).toEqual([[-11, "Browser tab audio"]]);
    const retired = new Set<unknown>([-12, -13, -14]);
    expect(PLATFORM_ITEMS.some(({ id }) => retired.has(id))).toBe(false);
  });

  test("asks for the address of a long list's first track before a deck has it", () => {
    const show = {
      id: "show",
      name: "ARSIDER",
      streamUrl: "page:https://radioblackout.org/podcast/rol/",
    };
    const station = { ...show, streamUrl: "https://radio.example/live" };
    expect(getDeckLibrarySourceIntent(show)).toEqual({
      source: { radio: show, type: "track" },
      type: "load",
    });
    expect(getDeckLibrarySourceIntent(station)).toEqual({
      source: { radio: station, type: "radio" },
      type: "load",
    });
  });

  test("uses the unified result location in station rows", () => {
    expect(
      toDjBrowserRadio({
        action: {
          radio: {
            description: "experimental",
            name: "Fango Radio",
            streamUrl: "https://radio.example/live",
          },
          type: "radio-browser",
        },
        country: "Italy",
        description: "experimental",
        key: "radio-browser:fango",
        name: "Fango Radio",
        sources: ["radio-browser"],
      }).description
    ).toBe("Italy");
  });
});
