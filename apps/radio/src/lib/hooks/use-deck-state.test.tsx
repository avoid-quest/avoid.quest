import { afterEach, beforeEach, expect, test } from "bun:test";

import { act, cleanup, renderHook } from "@testing-library/react";
import { JSDOM } from "jsdom";

import {
  createDefaultChannel,
  initializePlaybackSessions,
  playbackSessionsCollection,
} from "@/lib/collections/playback-sessions";
import { PLATFORM_ITEMS } from "@/lib/dj-library-sources";
import { pretendDecks } from "@/lib/player/fake-decks";
import { savedOf } from "@/lib/player/mix";
import { djDesk } from "@/lib/stores/dj-desk-store";

import { useDeckAState } from "./use-deck-state";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://radio.test",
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

let decks: ReturnType<typeof pretendDecks>;
beforeEach(async () => {
  await initializePlaybackSessions();
  decks = pretendDecks();
});
afterEach(() => {
  cleanup();
  decks.stop();
});

test("the same deck has the same actions through every render", () => {
  const { rerender, result } = renderHook(() => useDeckAState());
  const first = result.current.loadSource;
  rerender();
  expect(result.current.loadSource).toBe(first);
});

test("observes and cancels a pending platform source through the Deck adapter", async () => {
  decks.open();
  const { result } = renderHook(() => useDeckAState());
  const [pendingItem] = PLATFORM_ITEMS;
  if (!pendingItem) {
    throw new Error("Expected a platform picker library item");
  }

  await act(async () => {
    await result.current.loadSource({ radio: pendingItem, type: "library" });
  });

  expect(result.current.pendingPlatform).toBe("external");

  act(() => result.current.cancelPendingSource());

  expect(result.current.pendingPlatform).toBeUndefined();
});

test("a deck shows what this page plays, and what is saved once nothing plays here", async () => {
  await playbackSessionsCollection.stateWhenReady();
  for (const id of playbackSessionsCollection.state.keys()) {
    playbackSessionsCollection.delete(id);
  }
  playbackSessionsCollection.insert({
    activeChannelId: null,
    channels: [
      { ...createDefaultChannel("deck-a", "deck-a", 0), volume: 0.25 },
    ],
    crossfadePosition: 0.5,
    headphoneVolume: 1,
    id: "dj",
    masterVolume: 1,
    tempo: 120,
  });
  const { result } = renderHook(() => useDeckAState());
  expect(result.current.volume).toBe(0.25);

  act(() =>
    djDesk.setState(() => savedOf({ channels: { "deck-a": { volume: 0.75 } } }))
  );
  expect(result.current.volume).toBe(0.75);

  act(() => djDesk.setState(() => undefined));
  expect(result.current.volume).toBe(0.25);
});
