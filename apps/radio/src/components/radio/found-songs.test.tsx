import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";

import type { SongVersion } from "@avoid.quest/sources";
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { toast } from "sonner";

import { foundSongsCollection } from "@/lib/collections/found-songs";
import { playbackSessionsCollection } from "@/lib/collections/playback-sessions";
import { flushPlaybackSessionWrites } from "@/lib/collections/session-writes";
import * as decks from "@/lib/dj-deck";
import * as finder from "@/lib/found-songs/find-versions";
import { unanswered } from "@/lib/metadata/test-network";
import * as loaders from "@/lib/node-source-loaders";
import { useArrival } from "@/lib/stores/deck-arrival-store";
import {
  resetPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";
import type { ChannelRuntimeState } from "@/lib/stores/playback-runtime-store";
import { undoSong } from "@/lib/stores/song-deck-store";
import type { SongResult } from "@/lib/stores/song-deck-store";
import { present, standIn } from "@/lib/test-values";

import { installAnimationTestEnvironment } from "./dj/shared/animation-test-utils";

const importing = installAnimationTestEnvironment();
const { FoundSongs, foundWhen } = await import("./found-songs");
const { SongVersions } = await import("./song-versions");
const { DeckFoundSongs } = await import("./dj/deck-found-songs");
const { DeckNextLine } = await import("./dj/deck/deck-next-line");
const { RadioItemActions } = await import("./radio-item-actions");
const { DeckMenu } = await import("./dj/deck/deck-header");
const { DjRadioList } = await import("./dj/dj-radio-list");
const { SourceSearchPopover } = await import("./node/source-search-popover");
importing.restore();

const NOW = new Date(2026, 11, 23, 23, 0);
const at = (day: number, hour: number, minute: number) =>
  new Date(2026, 11, day, hour, minute).getTime();
const version = (
  id: string,
  source: "bandcamp" | "soundcloud",
  durationSec?: number
): SongVersion => ({
  certain: true,
  creator: { name: "Aphex Twin" },
  durationSec,
  id,
  kind: "track",
  source,
  title: "Xtal",
  type: "media",
  url: `https://${source}.test/${id}`,
});

let environment: ReturnType<typeof installAnimationTestEnvironment>;
const spies: { mockRestore: () => void }[] = [];
const empty = () => {
  for (const id of foundSongsCollection.state.keys()) {
    foundSongsCollection.delete(id);
  }
};

beforeEach(async () => {
  environment = installAnimationTestEnvironment();
  // jsdom has none, and the scroll area asks for them.
  Element.prototype.getAnimations = () => [];
  // A deck that changes after the press, by a late save of the tests before, shows no arrival.
  flushPlaybackSessionWrites();
  await playbackSessionsCollection.stateWhenReady();
  for (const id of playbackSessionsCollection.state.keys()) {
    playbackSessionsCollection.delete(id);
  }
  await foundSongsCollection.stateWhenReady();
  empty();
  foundSongsCollection.insert([
    { foundAt: at(22, 21, 58), id: "naima", station: "FIP", title: "Naima" },
    {
      artist: "Aphex Twin",
      foundAt: at(23, 22, 41),
      id: "xtal",
      station: "NTS 1",
      title: "Xtal",
    },
  ]);
  jest.useFakeTimers();
});
afterEach(async () => {
  onlineManager.setOnline(true);
  cleanup();
  resetPlaybackChannelRuntime("deck-a");
  await undoSong("deck-a");
  await act(() => jest.advanceTimersByTimeAsync(2));
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  for (const spy of spies.splice(0)) {
    spy.mockRestore();
  }
  environment.restore();
});
afterAll(empty);

type View = ReturnType<typeof render>;
const rows = (view: View) =>
  [...view.container.querySelectorAll("li")].map((row) =>
    [...row.querySelectorAll("p")].map((line) => line.textContent).join(" | ")
  );
const settle = () => act(() => jest.advanceTimersByTimeAsync(5));

test("lists the songs newest first, with artist and station", () => {
  const view = render(<FoundSongs />);
  expect(rows(view)).toEqual(["Xtal | Aphex Twin · NTS 1", "Naima | FIP"]);
});

const when = (time: number) => foundWhen(time, NOW);

test("the time says the day only when it isn't today", () => {
  expect(when(at(23, 22, 41))).toMatch(/^\D{0,3}\d\d:41/u);
  expect(when(at(22, 21, 58))).toMatch(/Tue.*58/u);
  expect(when(at(17, 23, 30))).toMatch(/Thu.*30/u);
  expect(when(at(16, 22, 0))).toContain("16");
  expect(when(at(16, 22, 0))).not.toContain(":");
  expect(when(new Date(2025, 11, 23).getTime())).toContain("2025");
});

test("a song can be copied and taken out, and an empty list says how songs get there", async () => {
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: (text: string) => Promise.resolve(copied.push(text)) },
  });
  const view = render(<FoundSongs />);
  fireEvent.click(view.getByRole("button", { name: "Copy Xtal" }));
  fireEvent.click(view.getByRole("button", { name: "Copy Naima" }));
  await settle();
  expect(copied).toEqual(["Aphex Twin – Xtal", "Naima"]);
  expect(view.getByRole("button", { name: "Copied Xtal" })).toBeTruthy();

  fireEvent.click(view.getByRole("button", { name: "Remove Xtal" }));
  await settle();
  expect(rows(view)).toEqual(["Naima | FIP"]);
  expect(document.activeElement).toBe(
    view.getByRole("group", { name: "Found songs" })
  );
  fireEvent.click(view.getByRole("button", { name: "Remove Naima" }));
  await settle();
  expect(view.container.textContent).toContain("Songs you identify");
});

test("a song that was removed comes back with Undo, in its place", async () => {
  const said = spyOn(toast, "success").mockReturnValue(1);
  spies.push(said);
  const view = render(<FoundSongs />);
  const before = rows(view);
  fireEvent.click(view.getByRole("button", { name: "Remove Naima" }));
  await settle();
  expect(rows(view)).toEqual(["Xtal | Aphex Twin · NTS 1"]);
  const [words, options] = said.mock.calls[0] ?? [];
  expect(words).toBe('Removed "Naima"');
  const action = options?.action;
  if (!(action && typeof action === "object" && "onClick" in action)) {
    throw new Error("Expected an Undo action");
  }
  const undo = () => act(() => action.onClick(standIn({})));
  undo();
  // Pressed twice, it is there once.
  undo();
  await settle();
  expect(rows(view)).toEqual(before);
});

const versionList = (
  found: SongVersion[] | Error,
  onLoad: (
    version: SongVersion,
    signal: AbortSignal
  ) => Promise<SongResult> = () => Promise.resolve("loaded")
) => {
  spies.push(
    spyOn(finder, "findVersions").mockImplementation((song) => {
      expect(song).toEqual({ artist: "Aphex Twin", title: "Xtal" });
      if (found instanceof Error) {
        return Promise.reject(found);
      }
      return Promise.resolve(found);
    })
  );
  return (
    <QueryClientProvider client={new QueryClient()}>
      <FoundSongs
        renderVersions={(song) => <SongVersions onLoad={onLoad} song={song} />}
      />
    </QueryClientProvider>
  );
};
const openXtal = async (view: View) => {
  fireEvent.click(view.getByRole("button", { name: /^Xtal/u }));
  await settle();
};

test("one press opens a song to its versions, and one more loads one", async () => {
  const loaded = mock(({ source }: SongVersion) =>
    Promise.resolve(
      source === "bandcamp" ? ("loaded" as const) : ("refused" as const)
    )
  );
  const view = render(
    versionList(
      [version("1", "soundcloud", 293), version("2", "bandcamp")],
      loaded
    )
  );
  await openXtal(view);
  fireEvent.click(
    view.getByRole("button", { name: "Load: Xtal from SoundCloud, 4:53" })
  );
  await settle();
  // It says so in its own row, and can't be pressed again.
  expect(
    view.getByText("Doesn't play here").closest("li")?.textContent
  ).toMatch(/^SoundCloud/u);
  expect(view.queryByRole("button", { name: /SoundCloud/u })).toBeNull();
  const button = view.getByRole("button", { name: "Load: Xtal from Bandcamp" });
  fireEvent.click(button);
  await settle();
  expect(loaded.mock.calls.map(([{ id }]) => id)).toEqual(["1", "2"]);
  expect(button.textContent).toBe("Load");

  await openXtal(view);
  expect(view.queryByRole("button", { name: /^Load/u })).toBeNull();
});

test("only the latest press loads, and none once the song is closed", async () => {
  const signals: AbortSignal[] = [];
  const view = render(
    versionList(
      [version("1", "soundcloud"), version("2", "bandcamp")],
      (_, signal) => {
        signals.push(signal);
        return unanswered(signal);
      }
    )
  );
  await openXtal(view);
  fireEvent.click(view.getByRole("button", { name: /SoundCloud/u }));
  fireEvent.click(view.getByRole("button", { name: /Bandcamp/u }));
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
  await openXtal(view);
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, true]);
});

test("says when a song isn't there, or nobody answers", async () => {
  const none = render(versionList([]));
  await openXtal(none);
  expect(none.container.textContent).toContain("Not found here.");
  none.unmount();
  // Offline it is asked too, and says so at once.
  onlineManager.setOnline(false);
  const down = render(versionList(new Error("down")));
  await openXtal(down);
  expect(down.container.textContent).toContain("Couldn't look for it.");
  // Online again it looks by itself.
  spyOn(finder, "findVersions").mockResolvedValue([version("1", "soundcloud")]);
  act(() => onlineManager.setOnline(true));
  await settle();
  expect(down.getByRole("button", { name: /SoundCloud/u })).toBeTruthy();
});

test("Single's menu opens the list, once there is a song in it", async () => {
  const radio = { id: "1", name: "One", streamUrl: "https://one.test" };
  const view = render(<RadioItemActions hasSongList radio={radio} />);
  const open = async () => {
    fireEvent.click(view.getByRole("button", { name: "Options for One" }));
    await settle();
    return view.queryByRole("menuitem", { name: "Found songs" });
  };
  fireEvent.click(present(await open()));
  await settle();
  // It loads with the first press.
  const list = await view.findByRole("group", { name: "Found songs" });
  expect(list.textContent).toContain("Naima");
  expect(list.closest("[data-open]")).not.toBeNull();
  fireEvent.keyDown(list, { key: "Escape" });
  await settle();
  expect(list.closest("[data-open]")).toBeNull();
  act(empty);
  expect(await open()).toBeNull();
});

const oneVersion = () => {
  const radio = { id: "x", name: "Xtal", streamUrl: "https://stream.test" };
  spies.push(
    spyOn(finder, "findVersions").mockResolvedValue([version("1", "bandcamp")]),
    spyOn(finder, "openVersion").mockResolvedValue({ radio, seconds: 293 })
  );
  return radio;
};

/** Deck A as it is, and what is loaded on it. */
const deckA = (state: Partial<ChannelRuntimeState> = {}) => {
  const load = mock((_: unknown) => Promise.resolve({ type: "loaded" }));
  spies.push(
    spyOn(decks, "getDjDeckModule").mockReturnValue(
      standIn<ReturnType<typeof decks.getDjDeckModule>>({
        deck: () => ({ load }),
      })
    )
  );
  setPlaybackChannelRuntime("deck-a", () => ({ soundId: "a", ...state }));
  return load;
};
/** Xtal, by the names it was found with. */
const XTAL_PAUSED: [unknown] = [
  {
    autoPlay: false,
    radio: expect.objectContaining({ id: "x", name: "Xtal" }),
    type: "track",
  },
];

test("a deck that waits gets a song, paused", async () => {
  oneVersion();
  const load = deckA();
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DjRadioList deckId="deck-a" radios={[]} />
      <DeckNextLine deckId="deck-a" />
    </QueryClientProvider>
  );
  expect(
    view.getAllByRole("tab").map(({ textContent }) => textContent)
  ).toEqual(["Stations", "Found songs", "Other sources"]);
  fireEvent.click(view.getByRole("tab", { name: "Found songs" }));
  await settle();
  await openXtal(view);
  fireEvent.click(await view.findByRole("button", { name: /^Load/u }));
  await settle();
  expect(load.mock.calls).toEqual([XTAL_PAUSED]);
});

test("a deck offers no other tab's sound to a browser that can't share it", async () => {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DjRadioList deckId="deck-a" radios={[]} />
    </QueryClientProvider>
  );
  fireEvent.click(view.getByRole("tab", { name: "Other sources" }));
  await settle();
  expect(view.queryByText("Audio file")).toBeTruthy();
  expect(view.queryByText("Browser tab audio")).toBeNull();
});

test("a deck's menu has the songs too, and while it plays one is next", async () => {
  oneVersion();
  const load = deckA({ isPlaying: true });
  const station = { id: "1", name: "One", streamUrl: "https://one.test" };
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DeckMenu deckId="deck-a" onReset={async () => {}} radio={station} />
      <DeckNextLine deckId="deck-a" />
    </QueryClientProvider>
  );
  fireEvent.click(view.getByRole("button", { name: "Deck A options" }));
  await settle();
  fireEvent.click(view.getByRole("menuitem", { name: "Found songs" }));
  const list = await view.findByRole("group", { name: "Found songs" });
  await openXtal(view);
  const button = await view.findByRole("button", { name: /^Next: Xtal/u });
  expect(button.textContent).toBe("Next");
  fireEvent.click(button);
  await settle();
  // It is on the deck's own line, so the list has nothing more to do.
  expect(list.closest("[data-open]")).toBeNull();
  const line = view.container.querySelector('[data-slot="song-line"]');
  expect(line?.textContent).toBe("XtalAphex TwinNext");
  expect(load).not.toHaveBeenCalled();
  act(() =>
    setPlaybackChannelRuntime("deck-a", () => ({
      hasEnded: true,
      isPlaying: false,
    }))
  );
  // After a second of silence.
  await waitFor(() => expect(load.mock.calls).toEqual([XTAL_PAUSED]), {
    timeout: 4000,
  });
});

test("the answer's list names the deck a song goes to", async () => {
  oneVersion();
  const sent: string[] = [];
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DeckFoundSongs
        deckId="deck-a"
        label="Deck A"
        onLoaded={() => sent.push("closed")}
      />
    </QueryClientProvider>
  );
  await openXtal(view);
  const button = await view.findByRole("button", { name: /^Deck A: Xtal/u });
  expect(button.textContent).toBe("Deck A");
  fireEvent.click(button);
  await settle();
  expect(sent).toEqual(["closed"]);
});

function Deck() {
  const arrival = useArrival("deck-a");
  return (
    <button data-testid="deck" onClick={arrival?.stop} type="button">
      {arrival?.radio.name ?? ""}
    </button>
  );
}

test("a version is on its deck from the press on, and can be stopped", async () => {
  oneVersion();
  const opening = Promise.withResolvers<null>();
  spies.push(spyOn(finder, "openVersion").mockReturnValue(opening.promise));
  resetPlaybackChannelRuntime("deck-a");
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DjRadioList deckId="deck-a" radios={[]} />
      <Deck />
    </QueryClientProvider>
  );
  const deck = view.getByTestId("deck");
  const shows = (name: string) =>
    waitFor(() => expect(deck.textContent).toBe(name));
  fireEvent.click(view.getByRole("tab", { name: "Found songs" }));
  await settle();
  await openXtal(view);
  const load = () => view.getByRole("button", { name: /^Load/u });
  fireEvent.click(load());
  await shows("Xtal");
  fireEvent.click(deck);
  await shows("");
  await settle();
  expect(load().textContent).toBe("Load");
  // A version that doesn't open gives the deck back.
  fireEvent.click(load());
  await shows("Xtal");
  opening.resolve(null);
  await shows("");
  expect(view.container.textContent).toContain("Doesn't play here");
});

test("Node adds a song paused, where its sources are searched", async () => {
  const radio = oneVersion();
  spies.push(
    spyOn(loaders, "loadSearchSource").mockImplementation((picked) =>
      Promise.resolve({
        radio: picked,
      })
    )
  );
  const added = mock((..._: unknown[]) => Promise.resolve());
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <SourceSearchPopover onLoad={added} radios={[]} />
    </QueryClientProvider>
  );
  fireEvent.click(view.getByRole("button", { name: "Search sources" }));
  await settle();
  await openXtal(view);
  fireEvent.click(view.getByRole("button", { name: /^Load/u }));
  await settle();
  expect(added.mock.calls).toEqual([[radio, { isPaused: true }]]);
  act(empty);
  expect(view.queryByText("Found songs")).toBeNull();
});

test("a version that doesn't open says the same in the list and on the deck", async () => {
  oneVersion();
  spies.push(spyOn(finder, "openVersion").mockResolvedValue(null));
  const load = deckA({ isPlaying: true });
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DeckFoundSongs deckId="deck-a" />
      <DeckNextLine deckId="deck-a" />
    </QueryClientProvider>
  );
  await openXtal(view);
  fireEvent.click(await view.findByRole("button", { name: /^Next: Xtal/u }));
  await settle();
  expect(view.getAllByText("Doesn't play here")).toHaveLength(2);
  expect(load).not.toHaveBeenCalled();
});
