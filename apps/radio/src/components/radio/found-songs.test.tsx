import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { toast } from "sonner";
import type { Action } from "sonner";

import type { Radio } from "@/lib/audio";
import { foundSongsCollection } from "@/lib/collections/found-songs";
import * as decks from "@/lib/dj-deck";
import * as finder from "@/lib/found-songs/find-versions";
import type { SongVersion } from "@/lib/found-songs/match-song";
import * as loaders from "@/lib/node-source-loaders";
import { useArrival } from "@/lib/stores/deck-arrival-store";
import {
  resetPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";

import { installAnimationTestEnvironment } from "./dj/shared/animation-test-utils";

const importing = installAnimationTestEnvironment();
const { FoundSongs, foundWhen } = await import("./found-songs");
const { SongVersions } = await import("./song-versions");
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
  platform: SongVersion["platform"],
  duration?: number
): SongVersion => ({
  artist: "Aphex Twin",
  duration,
  id,
  isCertain: true,
  platform,
  title: "Xtal",
  type: "track",
  url: `https://${platform}.test/${id}`,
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
});
afterEach(async () => {
  cleanup();
  await act(() => Bun.sleep(2));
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
const settle = () => act(() => Bun.sleep(5));

test("lists the songs newest first, with artist and station", () => {
  const view = render(<FoundSongs />);
  expect(rows(view)).toEqual(["Xtal | Aphex Twin · NTS 1", "Naima | FIP"]);
});

test("the time says the day only when it isn't today", () => {
  const when = (time: number) => foundWhen(time, NOW);
  expect(when(at(23, 22, 41))).toMatch(/^\D{0,3}\d\d:41/);
  expect(when(at(22, 21, 58))).toMatch(/Tue.*58/);
  expect(when(at(17, 23, 30))).toMatch(/Thu.*30/);
  expect(when(at(16, 22, 0))).toContain("16");
  expect(when(at(16, 22, 0))).not.toContain(":");
  expect(when(new Date(2025, 11, 23).getTime())).toContain("2025");
});

test("a song can be copied and taken out, and an empty list says how songs get there", async () => {
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => copied.push(text) },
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
  expect(view.container.textContent).toContain("Identify song");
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
  const action = options?.action as Action;
  const undo = () =>
    act(() => action.onClick({} as Parameters<Action["onClick"]>[0]));
  undo();
  // Pressed twice, it is there once.
  undo();
  await settle();
  expect(rows(view)).toEqual(before);
});

const versionList = (
  found: SongVersion[] | Error,
  onLoad: (radio: Radio) => void,
  blocked: string | null = null
) => {
  spies.push(
    spyOn(finder, "findVersions").mockImplementation(async (song) => {
      expect(song).toEqual({ artist: "Aphex Twin", title: "Xtal" });
      if (found instanceof Error) {
        throw found;
      }
      return found;
    })
  );
  return (
    <QueryClientProvider client={new QueryClient()}>
      <FoundSongs
        versions={(song) => (
          <SongVersions blocked={blocked} onLoad={onLoad} song={song} />
        )}
      />
    </QueryClientProvider>
  );
};
const openXtal = async (view: View) => {
  fireEvent.click(view.getByRole("button", { name: /^Xtal/ }));
  await settle();
};

test("one press opens a song to its versions, and one more loads one", async () => {
  const loaded = mock((_: Radio) => undefined);
  const radio = { name: "Xtal", streamUrl: "https://stream.test" } as Radio;
  spies.push(
    spyOn(finder, "openVersion").mockImplementation(async (url) =>
      url.includes("bandcamp") ? { radio, seconds: 293 } : null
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
    view.getByRole("button", { name: "Load Xtal from SoundCloud, 4:53" })
  );
  await settle();
  // It says so in its own row, and can't be pressed again.
  expect(
    view.getByText("Doesn't play here").closest("li")?.textContent
  ).toMatch(/^SoundCloud/);
  expect(view.queryByRole("button", { name: /SoundCloud/ })).toBeNull();
  expect(loaded).not.toHaveBeenCalled();
  fireEvent.click(
    view.getByRole("button", { name: "Load Xtal from Bandcamp" })
  );
  await settle();
  expect(loaded.mock.calls).toEqual([[radio]]);

  await openXtal(view);
  expect(view.queryByRole("button", { name: /^Load/ })).toBeNull();
});

test("nothing loads once the song is closed, or while it is blocked", async () => {
  const loaded = mock((_: Radio) => undefined);
  const opening = Promise.withResolvers<{ radio: Radio; seconds: number }>();
  const open = spyOn(finder, "openVersion").mockReturnValue(opening.promise);
  spies.push(open);
  const view = render(versionList([version("1", "bandcamp")], loaded));
  await openXtal(view);
  fireEvent.click(view.getByRole("button", { name: /^Load/ }));
  await openXtal(view);
  opening.resolve({ radio: {} as Radio, seconds: 1 });
  await settle();
  expect(loaded).not.toHaveBeenCalled();
  view.unmount();

  const blocked = render(
    versionList([version("1", "bandcamp")], loaded, "This deck is playing.")
  );
  await openXtal(blocked);
  const button = blocked.getByRole("button", { name: /^Load/ });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(blocked.container.textContent).toContain("This deck is playing.");
});

test("says when a song isn't there, or nobody answers", async () => {
  const none = render(versionList([], () => {}));
  await openXtal(none);
  expect(none.container.textContent).toContain("Not found here.");
  none.unmount();
  const down = render(versionList(new Error("down"), () => {}));
  await openXtal(down);
  expect(down.container.textContent).toContain("Couldn't look for it.");
});

test("Single's menu opens the list, once there is a song in it", async () => {
  const radio = { id: "1", name: "One", streamUrl: "https://one.test" };
  const view = render(<RadioItemActions hasSongList radio={radio} />);
  const open = async () => {
    fireEvent.click(view.getByRole("button", { name: "Options for One" }));
    await settle();
    return view.queryByRole("menuitem", { name: "Found songs" });
  };
  fireEvent.click((await open()) as HTMLElement);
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

test("a deck loads a song paused, and none while it plays", async () => {
  const radio = oneVersion();
  const load = mock(async (_: unknown) => ({ type: "loaded" }));
  spies.push(
    spyOn(decks, "getDjDeckModule").mockReturnValue({
      deck: () => ({ load }),
    } as unknown as ReturnType<typeof decks.getDjDeckModule>)
  );
  resetPlaybackChannelRuntime("deck-a");
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DjRadioList deckId="deck-a" radios={[]} />
    </QueryClientProvider>
  );
  expect(
    view.getAllByRole("tab").map(({ textContent }) => textContent)
  ).toEqual(["Stations", "Found songs", "Other sources"]);
  fireEvent.click(view.getByRole("tab", { name: "Found songs" }));
  await settle();
  await openXtal(view);
  fireEvent.click(view.getByRole("button", { name: /^Load/ }));
  await settle();
  expect(load.mock.calls).toEqual([
    [{ autoPlay: false, radio, type: "track" }],
  ]);

  for (const state of [{ isPlaying: true }, { isLoading: true }]) {
    act(() => {
      resetPlaybackChannelRuntime("deck-a");
      setPlaybackChannelRuntime("deck-a", () => state);
    });
    const button = view.getByRole("button", { name: /^Load/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(view.container.textContent).toContain("This deck is playing.");
  }
  // It started to play while the song was being opened.
  act(() => resetPlaybackChannelRuntime("deck-a"));
  fireEvent.click(view.getByRole("button", { name: /^Load/ }));
  act(() => setPlaybackChannelRuntime("deck-a", () => ({ isPlaying: true })));
  await settle();
  expect(load).toHaveBeenCalledTimes(1);
  act(() => resetPlaybackChannelRuntime("deck-a"));
});

test("a deck's menu has the songs too, while it plays, and loads one once it doesn't", async () => {
  const radio = oneVersion();
  const load = mock(async (_: unknown) => ({ type: "loaded" }));
  spies.push(
    spyOn(decks, "getDjDeckModule").mockReturnValue({
      deck: () => ({ load }),
    } as unknown as ReturnType<typeof decks.getDjDeckModule>)
  );
  resetPlaybackChannelRuntime("deck-a");
  setPlaybackChannelRuntime("deck-a", () => ({ isPlaying: true }));
  const station = { id: "1", name: "One", streamUrl: "https://one.test" };
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DeckMenu deckId="deck-a" onReset={async () => {}} radio={station} />
    </QueryClientProvider>
  );
  fireEvent.click(view.getByRole("button", { name: "Deck A options" }));
  await settle();
  fireEvent.click(view.getByRole("menuitem", { name: "Found songs" }));
  const list = await view.findByRole("group", { name: "Found songs" });
  await openXtal(view);
  const button = () =>
    view.getByRole("button", { name: /^Load/ }) as HTMLButtonElement;
  expect(button().disabled).toBe(true);
  act(() => resetPlaybackChannelRuntime("deck-a"));
  fireEvent.click(button());
  await settle();
  expect(load.mock.calls).toEqual([
    [{ autoPlay: false, radio, type: "track" }],
  ]);
  // The song is on the deck, so the list has nothing more to do.
  expect(list.closest("[data-open]")).toBeNull();
});

test("a version is on its deck from the press on, and can be stopped", async () => {
  oneVersion();
  const opening = Promise.withResolvers<null>();
  spies.push(spyOn(finder, "openVersion").mockReturnValue(opening.promise));
  resetPlaybackChannelRuntime("deck-a");
  function Deck() {
    const arrival = useArrival("deck-a");
    return (
      <button data-testid="deck" onClick={arrival?.stop} type="button">
        {arrival?.radio.name ?? ""}
      </button>
    );
  }
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DjRadioList deckId="deck-a" radios={[]} />
      <Deck />
    </QueryClientProvider>
  );
  const deck = view.getByTestId("deck");
  fireEvent.click(view.getByRole("tab", { name: "Found songs" }));
  await settle();
  await openXtal(view);
  const load = () => view.getByRole("button", { name: /^Load/ });
  fireEvent.click(load());
  await settle();
  expect(deck.textContent).toBe("Xtal");
  fireEvent.click(deck);
  await settle();
  expect(deck.textContent).toBe("");
  expect(load().textContent).toBe("Load");
  // A version that doesn't open gives the deck back.
  fireEvent.click(load());
  await settle();
  expect(deck.textContent).toBe("Xtal");
  opening.resolve(null);
  await settle();
  expect(deck.textContent).toBe("");
  expect(view.container.textContent).toContain("Doesn't play here");
});

test("Node adds a song paused, where its sources are searched", async () => {
  const radio = oneVersion();
  spies.push(
    spyOn(loaders, "loadSearchSource").mockImplementation(async (picked) => ({
      radio: picked,
    }))
  );
  const added = mock(async (..._: unknown[]) => undefined);
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <SourceSearchPopover onLoad={added} radios={[]} />
    </QueryClientProvider>
  );
  fireEvent.click(view.getByRole("button", { name: "Search sources" }));
  await settle();
  await openXtal(view);
  fireEvent.click(view.getByRole("button", { name: /^Load/ }));
  await settle();
  expect(added.mock.calls).toEqual([[radio, { isPaused: true }]]);
  act(empty);
  expect(view.queryByText("Found songs")).toBeNull();
});
