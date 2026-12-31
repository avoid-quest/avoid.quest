import {
  afterEach,
  beforeEach,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Radio } from "@/lib/audio";
import * as searching from "@/lib/hooks/use-external-search";
import * as sources from "@/lib/node-source-loaders";
import * as items from "@/lib/platform-item-loader";
import type { LoadPlatformItemResult } from "@/lib/platform-item-loader";
import type { SourceSearchResult } from "@/lib/source-search-workflow";
import { showArrivalOn, useArrival } from "@/lib/stores/deck-arrival-store";
import {
  resetPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";
import { present, standIn } from "@/lib/test-values";

import { installAnimationTestEnvironment } from "../shared/animation-test-utils";

const noop = () => undefined;

const importing = installAnimationTestEnvironment();
// Input change detection must initialize after the DOM is available.
const { act, cleanup, fireEvent, render } =
  await import("@testing-library/react");
const { ExternalSearch } = await import("./index");
importing.restore();

const result = (id: string): SourceSearchResult => ({
  artist: "Aphex Twin",
  duration: 294,
  id,
  platform: "bandcamp",
  title: `Song ${id}`,
  type: "track",
  url: `https://aphextwin.bandcamp.com/track/${id}`,
});
const RADIO: Radio = {
  id: "loaded",
  name: "Song a",
  platformMetadata: { itemType: "track", platform: "bandcamp", url: "" },
  streamUrl: "https://stream.test/a.mp3",
};

let environment: ReturnType<typeof installAnimationTestEnvironment>;
let found: {
  fail: (message: string) => void;
  progress: (results: SourceSearchResult[]) => void;
};
let loading = Promise.withResolvers<LoadPlatformItemResult>();
const spies: { mockRestore: () => void }[] = [];

beforeEach(() => {
  environment = installAnimationTestEnvironment();
  Element.prototype.getAnimations = () => [];
  resetPlaybackChannelRuntime("deck-b");
  loading = Promise.withResolvers();
  spies.push(
    spyOn(searching, "useExternalSearch").mockReturnValue(
      standIn<ReturnType<typeof searching.useExternalSearch>>({
        isPending: false,
        mutate: (
          params: { onProgress: typeof found.progress },
          on: { onError: (error: Error) => void }
        ) => {
          found = {
            fail: (message) => on.onError(new Error(message)),
            progress: params.onProgress,
          };
        },
        reset: () => undefined,
      })
    ),
    spyOn(items, "loadPlatformItem").mockImplementation(() => loading.promise)
  );
  jest.useFakeTimers();
});
afterEach(async () => {
  cleanup();
  await act(() => jest.advanceTimersByTimeAsync(2));
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  for (const spy of spies.splice(0)) {
    spy.mockRestore();
  }
  environment.restore();
});

/** What Deck B shows of a pick on its way. */
function DeckB() {
  const arrival = useArrival("deck-b");
  const metadata = arrival?.radio.platformMetadata as
    | { duration?: number }
    | undefined;
  return (
    <button data-testid="deck" onClick={arrival?.stop} type="button">
      {arrival
        ? [arrival.radio.name, metadata?.duration].filter(Boolean).join(" ")
        : ""}
    </button>
  );
}
const open = (onLoad = mock((_: Radio) => Promise.resolve())) => {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <ExternalSearch onArriving={showArrivalOn("deck-b")} onLoad={onLoad} />
      <DeckB />
    </QueryClientProvider>
  );
  return { onLoad, view };
};
type View = ReturnType<typeof open>["view"];
const settle = (ms = 5) => act(() => jest.advanceTimersByTimeAsync(ms));
const type = async (view: View, text: string) => {
  const input = view.getByRole("searchbox");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.submit(present(input.closest("form")));
  await settle();
};
const deck = (view: View) => view.getByTestId("deck").textContent;
const titles = (view: View) =>
  [
    ...view.container.querySelectorAll('[aria-label="Search results"] button'),
  ].map((row) => row.querySelector("p")?.textContent);
const search = async (view: View, ...ids: string[]) => {
  await type(view, "aphex twin");
  act(() => found.progress(ids.map(result)));
};
const pick = async (view: View, id: string) => {
  fireEvent.click(
    view.getByRole("button", { name: new RegExp(`Song ${id}`, "u") })
  );
  await settle();
};

test("a pick is on its deck from the press on, with all that is known", async () => {
  const { onLoad, view } = open();
  await search(view, "a", "b");
  await pick(view, "a");
  expect(deck(view)).toBe("Song a 294");
  expect(onLoad).not.toHaveBeenCalled();
  loading.resolve({ radio: RADIO, success: true });
  await settle();
  expect(onLoad.mock.calls).toMatchObject([[{ id: "loaded" }]]);
  expect(deck(view)).toBe("");
});

test("a pick that fails gives the deck back, and the results are still there", async () => {
  const { onLoad, view } = open();
  await search(view, "a", "b");
  await pick(view, "a");
  loading.resolve({ code: "X", error: "Nothing there.", success: false });
  await settle();
  expect(deck(view)).toBe("");
  expect(onLoad).not.toHaveBeenCalled();
  expect(titles(view)).toEqual(["Song a", "Song b"]);
  expect(view.container.textContent).toContain("Nothing there.");
});

test("a pick can be stopped on the deck, and the next one works", async () => {
  const { onLoad, view } = open();
  await search(view, "a", "b");
  await pick(view, "a");
  fireEvent.click(view.getByTestId("deck"));
  await settle();
  expect(deck(view)).toBe("");
  // What was stopped comes too late, whether or not something else is picked.
  loading.resolve({ radio: RADIO, success: true });
  await settle();
  expect(onLoad).not.toHaveBeenCalled();
  loading = Promise.withResolvers();
  await pick(view, "a");
  fireEvent.click(view.getByTestId("deck"));
  await settle();
  const first = loading;
  loading = Promise.withResolvers();
  await pick(view, "b");
  expect(deck(view)).toBe("Song b 294");
  first.resolve({ radio: RADIO, success: true });
  await settle();
  expect(onLoad).not.toHaveBeenCalled();
  expect(deck(view)).toBe("Song b 294");
});

test("a link shows where it leads until its names are known", async () => {
  const { onLoad, view } = open();
  await type(view, "https://aphextwin.bandcamp.com/track/xtal?from=search#x");
  expect(deck(view)).toBe("aphextwin.bandcamp.com/track/xtal");
  loading.resolve({ radio: RADIO, success: true });
  await settle();
  expect(onLoad.mock.calls).toMatchObject([[{ id: "loaded" }]]);
  expect(deck(view)).toBe("");
});

test("a link that lands late leaves the pick after it alone", async () => {
  const landing = Promise.withResolvers<undefined>();
  const { view } = open(mock(() => landing.promise));
  await type(view, "https://aphextwin.bandcamp.com/track/xtal");
  loading.resolve({ radio: RADIO, success: true });
  await settle();
  loading = Promise.withResolvers();
  await search(view, "b");
  await pick(view, "b");
  expect(deck(view)).toBe("Song b 294");
  landing.resolve(undefined);
  await settle();
  expect(deck(view)).toBe("Song b 294");
});

test("a link that was stopped comes too late", async () => {
  const { onLoad, view } = open();
  await type(view, "https://aphextwin.bandcamp.com/track/xtal");
  expect(view.container.textContent).toContain("Loading link…");
  const [, options] = spyOn(items, "loadPlatformItem").mock.calls.at(-1) ?? [];
  expect(options?.signal?.aborted).toBeFalse();
  fireEvent.click(view.getByTestId("deck"));
  await settle();
  expect(deck(view)).toBe("");
  // Nothing says that it still loads, and nobody asks for it any more.
  expect(view.container.textContent).not.toContain("Loading link…");
  expect(options?.signal?.aborted).toBeTrue();
  loading.resolve({ radio: RADIO, success: true });
  await settle();
  expect(onLoad).not.toHaveBeenCalled();
});

test("nothing takes the place of what a deck plays", async () => {
  setPlaybackChannelRuntime("deck-b", () => ({ isPlaying: true }));
  const { view } = open();
  await search(view, "a");
  await pick(view, "a");
  expect(deck(view)).toBe("");
  resetPlaybackChannelRuntime("deck-b");
});

test("what goes to the deck later ends a pick, which doesn't land any more", async () => {
  const { onLoad, view } = open();
  await search(view, "a", "b");
  await pick(view, "a");
  // The song that the other deck identified, for one.
  act(() => {
    showArrivalOn("deck-b")(
      {
        name: "Newer",
        platformMetadata: RADIO.platformMetadata,
        streamUrl: "",
      },
      () => undefined
    );
  });
  expect(deck(view)).toBe("Newer");
  loading.resolve({ radio: RADIO, success: true });
  await settle();
  expect(onLoad).not.toHaveBeenCalled();
  expect(deck(view)).toBe("Newer");
});

test("a new search, and leaving it, end what was on its way", async () => {
  const { view } = open();
  await search(view, "a");
  await pick(view, "a");
  fireEvent.change(view.getByRole("searchbox"), { target: { value: "new" } });
  expect(deck(view)).toBe("");
  await search(view, "a");
  await pick(view, "a");
  expect(deck(view)).toBe("Song a 294");
  view.rerender(<DeckB />);
  expect(deck(view)).toBe("");
});

test("results keep their places when more come in, and rows stand in for them only after a while", async () => {
  const { view } = open();
  await type(view, "aphex twin");
  const waiting = () =>
    view.container.querySelectorAll('[data-slot="skeleton"]').length;
  expect(waiting()).toBe(0);
  await settle(320);
  expect(waiting()).toBeGreaterThan(5);
  act(() => found.progress(["b", "c"].map(result)));
  expect(waiting()).toBe(0);
  act(() => found.progress(["a", "b", "d", "c"].map(result)));
  expect(titles(view)).toEqual(["Song b", "Song c", "Song a", "Song d"]);
});

test("a pick stays in the list, and lands, when better results push it out", async () => {
  const { onLoad, view } = open();
  await search(view, "a", "b");
  await pick(view, "a");
  act(() => found.progress(["b", "c"].map(result)));
  expect(titles(view)).toEqual(["Song a", "Song b", "Song c"]);
  loading.resolve({ radio: RADIO, success: true });
  await settle();
  expect(onLoad.mock.calls).toMatchObject([[{ id: "loaded" }]]);
  expect(deck(view)).toBe("");
  act(() => found.progress(["b", "c"].map(result)));
  expect(titles(view)).toEqual(["Song b", "Song c"]);
});

test("a search that fails gives the deck back", async () => {
  const { onLoad, view } = open();
  await search(view, "a");
  await pick(view, "a");
  act(() => found.fail("Nobody answers."));
  expect(deck(view)).toBe("");
  loading.resolve({ radio: RADIO, success: true });
  await settle();
  expect(onLoad).not.toHaveBeenCalled();
});

const station = (id: string): SourceSearchResult => ({
  ...result(id),
  platform: "radio-browser",
  radio: { id, name: `Song ${id}`, streamUrl: `https://stream.test/${id}` },
  type: "station",
});

test("a station that fails gives the deck back, also when others push it out", async () => {
  const checking = Promise.withResolvers<sources.SourceLoad>();
  spies.push(
    spyOn(sources, "loadSearchSource").mockReturnValue(checking.promise)
  );
  const { view } = open();
  await type(view, "aphex twin");
  act(() => found.progress(["a", "b"].map(station)));
  await pick(view, "a");
  expect(deck(view)).toBe("Song a");
  // Only so many stations are shown, and better ones came in.
  act(() => found.progress(["b", "c"].map(station)));
  checking.resolve({ error: "It doesn't answer." });
  await settle();
  expect(deck(view)).toBe("");
  expect(view.container.textContent).toContain("It doesn't answer.");
});

test("a link that leads nowhere gives the deck back and says so", async () => {
  const { view } = open();
  await type(view, "https://aphextwin.bandcamp.com/track/gone");
  expect(deck(view)).toBe("aphextwin.bandcamp.com/track/gone");
  loading.resolve({
    code: "X",
    error: "There's nothing at that link.",
    success: false,
  });
  await settle();
  expect(deck(view)).toBe("");
  expect(view.container.textContent).toContain("There's nothing at that link.");
});

const show = (name: string) =>
  showArrivalOn("deck-b")(
    { name, platformMetadata: RADIO.platformMetadata, streamUrl: "" },
    () => undefined
  );

test("an arrival that is over takes no newer one away", () => {
  const view = render(<DeckB />);
  let end: () => void = noop;
  act(() => {
    const first = show("One");
    end = show("Two");
    first();
  });
  expect(deck(view)).toBe("Two");
  act(() => end());
  expect(deck(view)).toBe("");
});

test("the place kept for a show fills without moving a row, with a show or without", async () => {
  const waiting = {
    ...result("show"),
    id: "leading-show",
    isPending: true as const,
  };
  const { view } = open();
  await type(view, "aphex twin");
  act(() => found.progress([waiting, result("a"), result("b")]));
  expect(titles(view)).toEqual(["Song a", "Song b"]);
  act(() =>
    found.progress([
      { ...result("show"), id: "leading-show" },
      result("c"),
      result("a"),
      result("b"),
    ])
  );
  expect(titles(view)).toEqual(["Song show", "Song a", "Song b", "Song c"]);

  await type(view, "autechre");
  act(() => found.progress([waiting, result("a"), result("b"), result("c")]));
  act(() => found.progress([result("a"), result("b"), result("c")]));
  // As before: a and b are the second and third row.
  expect(titles(view)).toEqual(["Song c", "Song a", "Song b"]);
});
