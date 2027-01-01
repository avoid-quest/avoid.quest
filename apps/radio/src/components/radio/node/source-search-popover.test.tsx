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
import { JSDOM } from "jsdom";

import type { Radio } from "@/lib/audio";
import type { SourceLoad } from "@/lib/node-source-loaders";
import type { SourceSearchResult } from "@/lib/source-search-workflow";
import {
  createStationIntake,
  stationIntake,
} from "@/lib/stations/external-station-workflow";
import { present, standIn } from "@/lib/test-values";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://radio.test",
});
dom.window.Element.prototype.getAnimations = () => [];

class ObserverStub {
  disconnect() {
    // JSDOM does not perform layout.
  }

  observe() {
    // JSDOM does not perform layout.
  }

  unobserve() {
    // JSDOM does not perform layout.
  }
}

for (const [key, value] of Object.entries({
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  CustomEvent: dom.window.CustomEvent,
  DocumentFragment: dom.window.DocumentFragment,
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  NodeFilter: dom.window.NodeFilter,
  navigator: dom.window.navigator,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  ResizeObserver: ObserverStub,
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

const { act, cleanup, fireEvent, render } =
  await import("@testing-library/react");
const { SourceSearchPopover } = await import("./source-search-popover");
const { ExternalSearch } = await import("../dj/external-search");
const searchHook = await import("@/lib/hooks/use-external-search");
const loaders = await import("@/lib/node-source-loaders");
const finder = await import("@/lib/found-songs/find-versions");
const { foundSongsCollection } = await import("@/lib/collections/found-songs");
beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  mock.restore();
});
const GARDEN_RESULT = /Garden/u;
const station: Radio = {
  id: "directory",
  name: "Garden",
  streamUrl: "https://stream.example/live",
};
const results: SourceSearchResult[] = [
  {
    artist: "",
    id: "garden",
    platform: "radio-browser",
    radio: station,
    title: "Garden",
    type: "station",
    url: station.streamUrl,
  },
];

function searchStub() {
  const reset = mock(() => undefined);
  const mutate = mock(
    (
      _params: unknown,
      callbacks: { onSuccess: (items: SourceSearchResult[]) => void }
    ) => callbacks.onSuccess(results)
  );
  spyOn(searchHook, "useExternalSearch").mockReturnValue(
    standIn<ReturnType<typeof searchHook.useExternalSearch>>({
      isPending: false,
      mutate,
      reset,
    })
  );
}
function submit(view: ReturnType<typeof render>, query: string) {
  const input = view.getByRole("searchbox");
  fireEvent.change(input, { target: { value: query } });
  fireEvent.submit(present(input.closest("form")));
}
function openSearch(
  onLoad = mock((_radio: Radio): Promise<void> => Promise.resolve())
) {
  searchStub();
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <SourceSearchPopover onLoad={onLoad} radios={[]} />
    </QueryClientProvider>
  );
  fireEvent.click(view.getByRole("button", { name: "Search sources" }));
  submit(view, "garden");
  fireEvent.click(view.getByRole("button", { name: GARDEN_RESULT }));
  return { onLoad, view };
}

test.each(["query", "close", "unmount"] as const)(
  "a %s cancels a pending toolbar pick before it can load",
  async (cancellation) => {
    const pending = Promise.withResolvers<SourceLoad>();
    const load = spyOn(loaders, "loadSearchSource").mockImplementation(
      () => pending.promise
    );
    const { view, onLoad } = openSearch();
    expect(load).toHaveBeenCalledTimes(1);
    if (cancellation === "query") {
      fireEvent.change(view.getByRole("searchbox"), {
        target: { value: "new" },
      });
    }
    if (cancellation === "close") {
      fireEvent.click(view.getByRole("button", { name: "Search sources" }));
    }
    if (cancellation === "unmount") {
      view.unmount();
    }
    await act(async () => {
      pending.resolve({ radio: station });
      await pending.promise;
    });
    expect(onLoad).not.toHaveBeenCalled();
  }
);

test("a query cancels a found song that still opens, and it can be loaded again", async () => {
  const opening = Promise.withResolvers<{ radio: Radio; seconds: number }>();
  spyOn(finder, "openVersion").mockReturnValue(opening.promise);
  spyOn(finder, "findVersions").mockResolvedValue([
    {
      certain: true,
      id: "1",
      kind: "track",
      source: "bandcamp",
      title: "Xtal",
      type: "media",
      url: "https://bandcamp.test/1",
    },
  ]);
  spyOn(loaders, "loadSearchSource").mockResolvedValue({ radio: station });
  await foundSongsCollection.stateWhenReady();
  foundSongsCollection.insert({
    foundAt: 1,
    id: "xtal",
    station: "NTS 1",
    title: "Xtal",
  });
  const settle = () => act(() => jest.advanceTimersByTimeAsync(5));
  const onLoad = mock((_radio: Radio): Promise<void> => Promise.resolve());
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <SourceSearchPopover onLoad={onLoad} radios={[]} />
    </QueryClientProvider>
  );
  fireEvent.click(view.getByRole("button", { name: "Search sources" }));
  fireEvent.click(view.getByRole("button", { name: /^Xtal/u }));
  await settle();
  fireEvent.click(view.getByRole("button", { name: /^Load/u }));
  fireEvent.change(view.getByRole("searchbox"), { target: { value: "new" } });
  opening.resolve({ radio: station, seconds: 293 });
  await settle();
  expect(onLoad).not.toHaveBeenCalled();
  expect(view.queryByRole("searchbox")).not.toBeNull();
  fireEvent.click(view.getByRole("button", { name: /^Load/u }));
  await settle();
  expect(onLoad).toHaveBeenCalledTimes(1);
  await act(() => {
    foundSongsCollection.delete("xtal");
    return Promise.resolve();
  });
});

test("a stale toolbar failure cannot replace the newer search", async () => {
  const pending = Promise.withResolvers<SourceLoad>();
  spyOn(loaders, "loadSearchSource").mockImplementation(() => pending.promise);
  const { view } = openSearch();
  fireEvent.change(view.getByRole("searchbox"), { target: { value: "new" } });
  await act(async () => {
    pending.resolve({ error: "Old pick failed" });
    await pending.promise;
  });
  expect(view.queryByText("Old pick failed")).toBeNull();
});

test("an old load completion cannot close a reopened toolbar search", async () => {
  const pending = Promise.withResolvers<void>();
  spyOn(loaders, "loadSearchSource").mockResolvedValue({ radio: station });
  const onLoad = mock(async (_radio: Radio) => pending.promise);
  const { view } = openSearch(onLoad);
  await act(async () => {
    await Promise.resolve();
  });
  expect(onLoad).toHaveBeenCalledTimes(1);
  const trigger = view.getByRole("button", { name: "Search sources" });
  fireEvent.click(trigger);
  fireEvent.click(trigger);
  await act(async () => {
    pending.resolve();
    await pending.promise;
  });
  expect(view.queryByRole("searchbox")).not.toBeNull();
});

test("a newer selection owns the toolbar error even if the older load rejects later", async () => {
  const first = Promise.withResolvers<SourceLoad>();
  const second = Promise.withResolvers<SourceLoad>();
  spyOn(loaders, "loadSearchSource")
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise);
  const { view, onLoad } = openSearch();
  fireEvent.click(view.getByRole("button", { name: GARDEN_RESULT }));
  await act(async () => {
    second.resolve({ error: "Current pick failed" });
    await second.promise;
  });
  expect(view.queryByText("Current pick failed")).not.toBeNull();
  await act(async () => {
    first.reject(new Error("Old pick rejected"));
    await Promise.resolve();
  });
  expect(view.queryByText("Old pick rejected")).toBeNull();
  expect(view.queryByText("Current pick failed")).not.toBeNull();
  expect(onLoad).not.toHaveBeenCalled();
});

test.each(["query", "unmount"] as const)(
  "a direct stream canceled by %s never enters the session collection",
  async (cancellation) => {
    const add = mock(() => undefined);
    const remove = mock(() => undefined);
    const intake = createStationIntake({
      adapters: {},
      saved: {
        add: () => Promise.resolve("unused"),
        getAll: () => [],
        update: () => Promise.resolve(),
      },
      session: { add, getAll: () => [], remove },
    });
    const create = spyOn(stationIntake, "createSession").mockImplementation(
      intake.createSession
    );
    const onLoad = mock(() => undefined);
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <ExternalSearch onLoad={onLoad} />
      </QueryClientProvider>
    );
    submit(view, "https://stream.example/live");
    expect(create).toHaveBeenCalledTimes(1);
    if (cancellation === "query") {
      fireEvent.change(view.getByRole("searchbox"), {
        target: { value: "new" },
      });
    } else {
      view.unmount();
    }
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(add).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(onLoad).not.toHaveBeenCalled();
  }
);

test.each([
  ["enters", false],
  ["canceled by a new query stays out of", true],
] as const)(
  "a DJ directory pick %s the session library",
  async (_, canceled) => {
    searchStub();
    const session: Radio[] = [];
    const intake = createStationIntake({
      adapters: {},
      saved: {
        add: () => Promise.resolve("unused"),
        getAll: () => [],
        update: () => Promise.resolve(),
      },
      session: {
        add: (radio) => {
          session.push(radio);
        },
        getAll: () => session,
        remove: () => undefined,
      },
    });
    spyOn(stationIntake, "createSession").mockImplementation(
      intake.createSession
    );
    const sessionsAtLoad: Radio[][] = [];
    const onLoad = mock((_radio: Radio) => {
      sessionsAtLoad.push([...session]);
    });
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <ExternalSearch onLoad={onLoad} radios={[]} />
      </QueryClientProvider>
    );
    submit(view, "garden");
    fireEvent.click(view.getByRole("button", { name: GARDEN_RESULT }));
    if (canceled) {
      fireEvent.change(view.getByRole("searchbox"), {
        target: { value: "new query" },
      });
    }
    await act(() => jest.advanceTimersByTimeAsync(0));
    expect(session).toHaveLength(canceled ? 0 : 1);
    expect(onLoad).toHaveBeenCalledTimes(canceled ? 0 : 1);
    if (!canceled) {
      expect(sessionsAtLoad[0]).toHaveLength(1);
    }
  }
);

test("station library search respects the supplied visible collection instead of restoring hidden defaults", async () => {
  const { renderHook } = await import("@testing-library/react");
  const { radios } = await import("@/lib/const");
  const adapters = await import("@/lib/stations/station-discovery-adapters");
  const { createStationDiscovery } =
    await import("@/lib/stations/station-discovery");
  const offline = { search: () => Promise.resolve([]) };
  spyOn(adapters, "createProductionStationDiscovery").mockImplementation(() =>
    createStationDiscovery({
      radioBrowser: offline,
      radioGarden: offline,
      streamProbe: { prepare: () => Promise.resolve(null) },
    })
  );
  const client = new QueryClient();
  const { result } = renderHook(() => searchHook.useExternalSearch(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const [curated] = radios;
  if (!curated) {
    throw new Error("Missing curated fixture");
  }
  /** Asks for the station's name; the search first waits until nobody types any more. */
  const search = (knownStations: Radio[]) =>
    act(async () => {
      const found = result.current.mutateAsync({
        knownStations,
        platform: "local",
        query: curated.name,
      });
      await jest.advanceTimersByTimeAsync(300);
      return found;
    });
  let matches = await search([]);
  expect(matches).toEqual([]);
  const visible = { ...curated, id: "visible-station" };
  matches = await search([visible]);
  expect(matches).toHaveLength(1);
  expect(matches[0]?.radio).toMatchObject({ id: visible.id });
  client.clear();
});
