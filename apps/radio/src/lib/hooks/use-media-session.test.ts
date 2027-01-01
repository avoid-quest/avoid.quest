import {
  afterEach,
  describe,
  expect,
  mock,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { createElement } from "react";

import type { Radio } from "@/lib/audio";
import * as foundSongs from "@/lib/collections/found-songs";
import type { OnAir } from "@/lib/metadata/display";
import {
  IDLE_RADIO_DOCUMENT_TITLE,
  RADIO_DOCUMENT_TITLE_SUFFIX,
} from "@/lib/metadata/display";
import { getRadioMetadataConfig } from "@/lib/metadata/radio-config";
import { asFetch } from "@/lib/metadata/test-network";
import { leadStore, modes } from "@/lib/player/current";
import * as recognize from "@/lib/recognize/identify-sound";
import { askSong } from "@/lib/stores/song-question-store";

import { useMediaSession } from "./use-media-session";
import { radioMetadataKeys } from "./use-radio-metadata";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://radio.test",
});

/** The player looks after the lock screen, so this stays as it is. */
const mediaSession = { metadata: null, playbackState: "none" };
Object.defineProperty(dom.window.navigator, "mediaSession", {
  configurable: true,
  value: mediaSession,
});

for (const [key, value] of Object.entries({
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  navigator: dom.window.navigator,
  window: dom.window,
})) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
}

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  configurable: true,
  value: true,
  writable: true,
});

// React DOM checks for input events when it loads, so it loads after the DOM.
const { act, cleanup, renderHook, waitFor } =
  await import("@testing-library/react");

const client = new QueryClient({
  defaultOptions: { queries: { retryDelay: 0 } },
});
const render = <Result, Props>(
  hook: (props: Props) => Result,
  options?: { initialProps: Props }
) =>
  renderHook(hook, {
    ...options,
    wrapper: ({ children }) =>
      createElement(QueryClientProvider, { client }, children),
  });

afterEach(() => {
  cleanup();
  setSystemTime();
});

test("in Node the title counts what plays of the patch", () => {
  const view = render(
    ({ playingCount }: { playingCount: number }) =>
      useMediaSession({ mode: "node", playingCount }),
    { initialProps: { playingCount: 2 } }
  );
  expect(document.title).toBe(`Node patch (2)${RADIO_DOCUMENT_TITLE_SUFFIX}`);
  view.rerender({ playingCount: 1 });
  expect(document.title).toBe(`Node patch (1)${RADIO_DOCUMENT_TITLE_SUFFIX}`);
  view.rerender({ playingCount: 0 });
  expect(document.title).toBe(IDLE_RADIO_DOCUMENT_TITLE);
  view.rerender({ playingCount: 1 });
  view.unmount();
  expect(document.title).toBe(IDLE_RADIO_DOCUMENT_TITLE);
});

test("in DJ mode the title names both decks", () => {
  const one = { name: "KEXP", streamUrl: "https://radio.example/kexp.mp3" };
  const two = { name: "NTS 1", streamUrl: "https://radio.example/nts.mp3" };
  const initialProps: { deckB: Radio | null } = { deckB: two };
  const view = render(
    ({ deckB }: typeof initialProps) =>
      useMediaSession({ deckA: one, deckB, mode: "dj" }),
    { initialProps }
  );
  expect(document.title).toBe(`KEXP | NTS 1${RADIO_DOCUMENT_TITLE_SUFFIX}`);
  view.rerender({ deckB: null });
  expect(document.title).toBe(`KEXP${RADIO_DOCUMENT_TITLE_SUFFIX}`);
});

const show = (title: string) => ({
  expiresAt: 1,
  isLive: true,
  sampledAt: 0,
  title,
});

describe("what is on", () => {
  const radio: Radio = {
    id: "kexp",
    metadataConfig: { kind: "icy" },
    name: "KEXP",
    streamUrl: "https://radio.example/kexp.mp3",
  };

  afterEach(() => {
    modes.tellOnAir = undefined;
    leadStore.setState(() => ({ isPlaying: false, radio: null }));
  });

  test("tells the player what is on at the one that is heard, and leaves the lock screen to it", async () => {
    const tellOnAir = mock((_radio: Radio, _now: OnAir | null) => undefined);
    modes.tellOnAir = tellOnAir;
    const now = show("A song");
    client.setQueryData(
      radioMetadataKeys.stream(
        radio.streamUrl,
        getRadioMetadataConfig(radio) ?? undefined
      ),
      { data: now, ok: true, refreshAfterMs: 60_000 }
    );
    const view = render(() =>
      useMediaSession({ isPlaying: true, metadata: now, mode: "single", radio })
    );
    // Nothing is heard yet.
    expect(tellOnAir).not.toHaveBeenCalled();
    act(() => leadStore.setState(() => ({ isPlaying: true, radio })));
    expect(tellOnAir.mock.calls).toEqual([[radio, now]]);
    view.rerender();
    expect(tellOnAir).toHaveBeenCalledTimes(1);
    // A song that somebody identifies says more than the show it is in.
    const spies = [
      spyOn(recognize, "identifySound").mockResolvedValue({
        provider: "shazam",
        title: "Just identified",
      }),
      spyOn(foundSongs, "keepSong").mockReturnValue(undefined),
    ];
    await act(() => askSong("single", radio, "sound"));
    expect(tellOnAir).toHaveBeenLastCalledWith(radio, {
      images: [],
      title: "Just identified",
    });
    for (const spy of spies) {
      spy.mockRestore();
    }
    expect(document.title).toBe(`A song${RADIO_DOCUMENT_TITLE_SUFFIX}`);
    expect(mediaSession).toEqual({ metadata: null, playbackState: "none" });
  });

  test("a show that is over goes when nobody says what came next", async () => {
    const noon = Date.parse("2026-10-23T12:00:00Z");
    setSystemTime(noon);
    // On another station nobody has identified a song.
    const other: Radio = {
      ...radio,
      id: "nts",
      streamUrl: "https://radio.example/nts.mp3",
    };
    const tellOnAir = mock((_radio: Radio, _now: OnAir | null) => undefined);
    modes.tellOnAir = tellOnAir;
    const { fetch } = globalThis;
    globalThis.fetch = asFetch(mock(() => Promise.reject(new Error("down"))));
    const put = (now: object) =>
      client.setQueryData(
        radioMetadataKeys.stream(
          other.streamUrl,
          getRadioMetadataConfig(other) ?? undefined
        ),
        { data: now, ok: true, refreshAfterMs: 0 },
        { updatedAt: noon - 60_000 }
      );
    try {
      const still = { ...show("Still on"), endsAt: noon + 60_000 };
      put(still);
      const view = render(() =>
        useMediaSession({ mode: "node", playingCount: 1 })
      );
      act(() => leadStore.setState(() => ({ isPlaying: true, radio: other })));
      await act(() =>
        waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2))
      );
      expect(tellOnAir.mock.calls).toEqual([[other, still]]);
      view.unmount();
      put({ ...show("Over"), endsAt: noon - 1000 });
      render(() => useMediaSession({ mode: "node", playingCount: 1 }));
      await act(() =>
        waitFor(() => expect(tellOnAir).toHaveBeenLastCalledWith(other, null))
      );
    } finally {
      globalThis.fetch = fetch;
    }
  });
});
