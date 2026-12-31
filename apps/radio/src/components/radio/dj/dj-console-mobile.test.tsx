// biome-ignore-all lint/performance/noJsxPropsBind: handlers of the test
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Radio } from "@/lib/audio";
import {
  initializePlaybackSessions,
  updatePlaybackChannel,
} from "@/lib/collections/playback-sessions";
import { pretendDecks } from "@/lib/player/fake-decks";
import { pretendPlays } from "@/lib/player/fake-player";
import { setDjError } from "@/lib/stores/dj-runtime-store";
import {
  resetPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";
import { sendSong, undoSong } from "@/lib/stores/song-deck-store";

import { installAnimationTestEnvironment } from "./shared/animation-test-utils";

const DECK_A_TAB = /^A/u;
const DECK_B_TAB = /^B/u;
const handleChange = () => undefined;

const importing = installAnimationTestEnvironment();
// React DOM checks for input events when it loads, so it loads after the DOM.
const { act, cleanup, fireEvent, render, within } =
  await import("@testing-library/react");
const { DjConsoleMobile } = await import("./dj-console-mobile");
importing.restore();

let clock: ReturnType<typeof installAnimationTestEnvironment>;
let decks: ReturnType<typeof pretendDecks>;
beforeEach(async () => {
  clock = installAnimationTestEnvironment();
  // jsdom has none, and the scroll area asks for them.
  Element.prototype.getAnimations = () => [];
  await initializePlaybackSessions();
  decks = pretendDecks();
  jest.useFakeTimers();
});
afterEach(async () => {
  cleanup();
  await act(() => jest.advanceTimersByTimeAsync(0));
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  decks.stop();
  resetPlaybackChannelRuntime("deck-b");
  clock.restore();
});

function consoleView() {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <DjConsoleMobile
        crossfadePosition={0.5}
        deckACueEnabled={false}
        deckBCueEnabled={false}
        isCueActive={false}
        masterVolume={0.8}
        onCrossfadeChange={handleChange}
        onDeckACueChange={handleChange}
        onDeckBCueChange={handleChange}
        onMasterVolumeChange={handleChange}
        radios={[]}
      />
    </QueryClientProvider>
  );
}

/** A deck's own part of the page, also while it is out of sight. */
const deckOf = (view: ReturnType<typeof render>, name: "A" | "B") =>
  view.getByLabelText(`Deck ${name}`);

const setDeckB = (radio: Radio | null) =>
  updatePlaybackChannel("dj", "deck-b", (draft) => {
    draft.radio = radio;
  });

describe("DjConsoleMobile", () => {
  test("mounts both panels and hides the inactive deck", () => {
    setDeckB({
      id: "b",
      name: "Song B",
      platformMetadata: { itemType: "track", platform: "bandcamp", url: "" },
      streamUrl: "https://track.test/b",
    });
    const heard = pretendPlays("sound-b", "deck-b");
    try {
      setPlaybackChannelRuntime("deck-b", () => ({
        isPlaying: true,
        soundId: "sound-b",
      }));
      const view = render(consoleView());
      const hidden = () =>
        [deckOf(view, "A"), deckOf(view, "B")].map((deck) =>
          Boolean(deck.closest("[hidden][inert]"))
        );
      expect(hidden()).toEqual([false, true]);
      // Nobody sees how far its song is, so it isn't asked.
      act(() => clock.advance(1000));
      expect(heard.time).not.toHaveBeenCalled();
      fireEvent.click(view.getByRole("tab", { name: DECK_B_TAB }));
      expect(hidden()).toEqual([true, false]);
      act(() => clock.advance(1000));
      expect(heard.time).toHaveBeenCalledWith("deck-b");
    } finally {
      heard.stop();
      setDeckB(null);
    }
  });

  test("a deck out of sight says on its tab that it failed", () => {
    const words = "Couldn't reach it. Press Play again.";
    const view = render(consoleView());
    act(() => setDjError(words, "deck-b"));
    expect(view.getByRole("tab", { name: DECK_B_TAB }).textContent).toBe(
      "BEmpty"
    );
    expect(view.getByRole("img", { name: words })).toBeTruthy();
    expect(view.getByRole("status").textContent).toBe(`Deck B: ${words}`);
    // Also while the track before the one that failed still plays.
    act(() => setPlaybackChannelRuntime("deck-b", () => ({ isPlaying: true })));
    expect(view.getByRole("img", { name: words })).toBeTruthy();
    act(() =>
      setPlaybackChannelRuntime("deck-b", () => ({ isPlaying: false }))
    );
    // Opened, the deck says it itself.
    fireEvent.click(view.getByRole("tab", { name: DECK_B_TAB }));
    expect(view.queryByRole("img", { name: words })).toBeNull();
    expect(view.getByRole("status").textContent).toBe("");
    act(() => setDjError(null, "deck-b"));
    fireEvent.click(view.getByRole("tab", { name: DECK_A_TAB }));
    act(() => clock.advance(1000));
  });

  test("a deck out of sight says on its tab that a song is next there", async () => {
    setPlaybackChannelRuntime("deck-b", () => ({ isPlaying: true }));
    const view = render(consoleView());
    await act(async () => {
      await sendSong("deck-b", { title: "Xtal" }, () =>
        Promise.resolve({
          name: "Xtal",
          streamUrl: "https://track.test/xtal",
        })
      );
    });
    expect(
      [
        ...view
          .getByRole("tab", { name: DECK_B_TAB })
          .querySelectorAll("[aria-label]"),
      ].map((sign) => sign.getAttribute("aria-label"))
    ).toEqual(["Next: Xtal", "Playing"]);
    // Opened, the deck shows it itself.
    fireEvent.click(view.getByRole("tab", { name: DECK_B_TAB }));
    expect(view.queryByRole("img", { name: "Next: Xtal" })).toBeNull();
    resetPlaybackChannelRuntime("deck-b");
    await act(() => undoSong("deck-b"));
    fireEvent.click(view.getByRole("tab", { name: DECK_A_TAB }));
    act(() => clock.advance(1000));
  });

  test("A to B to A retains per-deck search and unapplied draft state", () => {
    const view = render(consoleView());
    const [a, b] = [deckOf(view, "A"), deckOf(view, "B")];
    const search = (deck: HTMLElement) =>
      within(deck).getByRole("searchbox", { hidden: true });
    const query = search(a);
    fireEvent.change(query, { target: { value: "ambient" } });
    // What the deck lists while nothing is searched for.
    const sources = within(a).getByRole("tab", { name: "Other sources" });
    fireEvent.click(sources);
    fireEvent.click(view.getByRole("tab", { name: DECK_B_TAB }));
    expect(search(a).closest("[hidden]")).toBeTruthy();
    expect(search(b).closest("[hidden]")).toBeNull();
    fireEvent.change(search(b), { target: { value: "jazz" } });
    fireEvent.click(view.getByRole("tab", { name: DECK_A_TAB }));
    expect(search(a)).toBe(query);
    expect(within(a).getByDisplayValue("ambient")).toBe(query);
    expect(sources.getAttribute("aria-selected")).toBe("true");
    expect(within(b).getByDisplayValue("jazz")).toBe(search(b));
    act(() => clock.advance(1000));
  });
});
