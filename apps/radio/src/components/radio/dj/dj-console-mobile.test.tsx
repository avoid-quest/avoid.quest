// biome-ignore-all lint/performance/noJsxPropsBind: local state in the panel test double
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { setDjError } from "@/lib/stores/dj-runtime-store";
import {
  resetPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";
import { sendSong, undoSong } from "@/lib/stores/song-deck-store";

import { installAnimationTestEnvironment } from "./shared/animation-test-utils";

const renderedDeckIds: string[] = [];
const DECK_A_TAB = /^A/u;
const DECK_B_TAB = /^B/u;
const handleChange = () => undefined;

void mock.module("./deck/deck-panel", () => ({
  DeckPanel: ({ deckId, visible }: { deckId: string; visible: boolean }) => {
    const [query, setQuery] = useState("");
    const [draft, setDraft] = useState("");
    renderedDeckIds.push(deckId);
    return (
      <div data-visible={visible}>
        {deckId}
        <input
          aria-label={`${deckId} query`}
          onInput={(event) => setQuery(event.currentTarget.value)}
          value={query}
        />
        <textarea
          aria-label={`${deckId} draft`}
          onInput={(event) => setDraft(event.currentTarget.value)}
          value={draft}
        />
      </div>
    );
  },
}));

void mock.module("@/components/settings/settings-button", () => ({
  SettingsButton: () => <button type="button">settings</button>,
}));

let DjConsoleMobile: (typeof import("./dj-console-mobile"))["DjConsoleMobile"];
let clock: ReturnType<typeof installAnimationTestEnvironment>;
beforeAll(async () => {
  ({ DjConsoleMobile } = await import("./dj-console-mobile"));
});
beforeEach(() => {
  clock = installAnimationTestEnvironment();
});
afterEach(() => {
  cleanup();
  clock.restore();
});

function consoleView() {
  return (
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
  );
}

describe("DjConsoleMobile", () => {
  test("mounts both panels and hides the inactive deck", () => {
    renderedDeckIds.length = 0;
    const html = renderToStaticMarkup(consoleView());
    expect(renderedDeckIds).toEqual(["deck-a", "deck-b"]);
    expect(html.includes('hidden=""')).toBeTrue();
    expect(html.includes('inert=""')).toBeTrue();
    expect(html.includes('data-visible="false"')).toBeTrue();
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
    const query = view.getByLabelText("deck-a query") as HTMLInputElement;
    const draft = view.getByLabelText("deck-a draft") as HTMLTextAreaElement;
    fireEvent.input(query, { target: { value: "ambient" } });
    fireEvent.input(draft, { target: { value: "unapplied processor" } });
    fireEvent.click(view.getByRole("tab", { name: DECK_B_TAB }));
    expect(
      view.getByLabelText("deck-a query").closest("[hidden]")
    ).toBeTruthy();
    expect(view.getByLabelText("deck-b query").closest("[hidden]")).toBeNull();
    fireEvent.input(view.getByLabelText("deck-b query"), {
      target: { value: "jazz" },
    });
    fireEvent.click(view.getByRole("tab", { name: DECK_A_TAB }));
    expect(view.getByLabelText("deck-a query")).toBe(query);
    expect(query.value).toBe("ambient");
    expect(draft.value).toBe("unapplied processor");
    expect(
      (view.getByLabelText("deck-b query") as HTMLInputElement).value
    ).toBe("jazz");
    act(() => clock.advance(1000));
  });
});
