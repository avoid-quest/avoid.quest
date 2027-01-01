/** biome-ignore-all lint/performance/noJsxPropsBind: test harnesses pass inline handlers */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";

import type { Radio } from "@/lib/audio";
import type {
  StationDirectoryAdapter,
  StationDiscoveryCandidate,
} from "@/lib/stations/station-discovery";
import { instanceOf } from "@/lib/test-values";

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
  CustomEvent: dom.window.CustomEvent,
  DocumentFragment: dom.window.DocumentFragment,
  document: dom.window.document,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  NodeFilter: dom.window.NodeFilter,
  navigator: dom.window.navigator,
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

// The real discovery over offline directories: only saved stations match.
const { createStationDiscovery } =
  await import("@/lib/stations/station-discovery");
const server = await import("@/lib/platform-client");
const items = await import("@/lib/platform-item-loader");
const offline = { search: () => Promise.resolve([]) };
let browserSearch: StationDirectoryAdapter["search"] = offline.search;
let gardenSearch: StationDirectoryAdapter["search"] = offline.search;
beforeEach(() => {
  jest.useFakeTimers();
  browserSearch = offline.search;
  gardenSearch = offline.search;
});
const adapters = await import("@/lib/stations/station-discovery-adapters");
const discovery = spyOn(
  adapters,
  "createProductionStationDiscovery"
).mockImplementation(() =>
  createStationDiscovery({
    radioBrowser: {
      search: (query, options) => browserSearch(query, options),
    },
    radioGarden: { search: (query, options) => gardenSearch(query, options) },
    streamProbe: { prepare: (candidate) => Promise.resolve(candidate) },
  })
);
afterAll(() => discovery.mockRestore());

// React DOM checks for input events when it loads, so it loads after the DOM.
const { act, cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");

afterEach(() => {
  cleanup();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

let RadioSearchBar: (typeof import("./radio-search-bar"))["RadioSearchBar"];

beforeAll(async () => {
  ({ RadioSearchBar } = await import("./radio-search-bar"));
  // It loads with the first shows, and the test clock doesn't wait for a real import.
  await import("./single/show-rows");
});

const kexp: Radio = {
  enabled: true,
  id: "kexp",
  name: "KEXP",
  streamUrl: "https://radio.example/kexp.mp3",
};
const noop = () => undefined;
const LINK = "https://stream.example/live";

function deferred<T>() {
  let resolve: (value: T) => void = noop;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function renderSearch({
  onSelectLocal = noop,
  onSelectDiscovered = noop,
  onSaveDiscovered,
  radios = [kexp],
  onSubmitUrl,
  playsShows,
  ...initial
}: {
  initialQuery?: string;
  playsShows?: boolean;
  isInitiallyFocused?: boolean;
  onSelectLocal?: (radio: Radio) => void;
  onSelectDiscovered?: (radio: Radio) => void;
  onSaveDiscovered?: (radio: Radio) => void;
  radios?: Radio[];
  onSubmitUrl?: (url: string, signal: AbortSignal) => Promise<string | null>;
}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <RadioSearchBar
        {...initial}
        onSaveDiscovered={onSaveDiscovered}
        onSelectDiscovered={onSelectDiscovered}
        onSelectLocal={onSelectLocal}
        onSubmitUrl={onSubmitUrl}
        playsShows={playsShows}
        radios={radios}
      />
    </QueryClientProvider>
  );
  const search = instanceOf(
    HTMLInputElement,
    view.getByRole("combobox", { name: "Search stations" })
  );
  // React DOM may have loaded before any DOM in a full run, in which case
  // it watches focus and key events for input instead of change events.
  const type = (value: string) => {
    fireEvent.focusIn(search);
    fireEvent.change(search, { target: { value } });
    fireEvent.keyUp(search, { key: value.at(-1) ?? "" });
  };
  return { search, type, view };
}

describe("RadioSearchBar after the first screen", () => {
  test("goes on with what was typed, cursor at its end", () => {
    const { search } = renderSearch({
      initialQuery: "kex",
      isInitiallyFocused: true,
    });
    expect(search.value).toBe("kex");
    expect(document.activeElement).toBe(search);
    expect(search.selectionStart).toBe(3);
  });

  test("leaves focus alone when nobody was typing", () => {
    const { search } = renderSearch({ initialQuery: "kex" });
    expect(document.activeElement).not.toBe(search);
  });
});

describe("RadioSearchBar and past shows", () => {
  const show = {
    artist: "Radio BlackOut",
    id: "radio-shows-arsider",
    isList: true as const,
    platform: "radio-shows" as const,
    title: "ARSIDER",
    type: "show" as const,
    url: "https://radioblackout.org/shows/arsider/",
  };
  const episode = {
    artist: "",
    id: "radio-shows-rol",
    platform: "radio-shows" as const,
    title: "ROL",
    type: "episode" as const,
    url: "https://radioblackout.org/podcast/rol/",
  };
  const rol: Radio = {
    id: "rol",
    name: "ROL",
    streamUrl: "https://media.example/rol.mp3",
  };
  const spies: { mockRestore: () => void }[] = [];
  afterEach(() => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
  });
  const withServer = () => {
    const search = spyOn(server, "searchShows").mockResolvedValue([
      show,
      episode,
    ]);
    const open = spyOn(server, "openSourceList").mockResolvedValue({
      page: { items: [episode] },
      title: "ARSIDER",
      type: "show",
      url: show.url,
    });
    const load = spyOn(items, "loadPlatformItem").mockResolvedValue({
      radio: rol,
      success: true,
    });
    spies.push(search, open, load);
    return { load, open, search };
  };

  test("asks for them once somebody stops typing, and Enter opens the first when no station fits", async () => {
    const { load, open, search } = withServer();
    const onSelectDiscovered = mock((_radio: Radio) => undefined);
    const {
      search: field,
      type,
      view,
    } = renderSearch({ onSelectDiscovered, playsShows: true });
    type("ars");
    type("arsider");
    await view.findByRole("region", { name: "Past shows" }, { timeout: 3000 });
    expect(search.mock.calls.map(([query]) => query)).toEqual(["arsider"]);

    fireEvent.keyDown(field, { key: "Enter" });
    await view.findByRole("region", { name: "ARSIDER" }, { timeout: 3000 });
    expect(open.mock.calls[0]?.[0]).toBe(show.url);
    expect(view.queryByRole("button", { name: "Load all" })).toBeNull();

    fireEvent.click(view.getByRole("button", { name: /ROL/u }));
    await waitFor(() => expect(onSelectDiscovered).toHaveBeenCalledWith(rol));
    expect(load.mock.calls[0]?.[0]).toBe(episode.url);
    expect(field.value).toBe("");
  });

  test("a show's link opens it, and another link still loads", async () => {
    const { open } = withServer();
    const onSubmitUrl = mock(() => Promise.resolve(null));
    const {
      search: field,
      type,
      view,
    } = renderSearch({ onSubmitUrl, playsShows: true });
    type(show.url);
    fireEvent.keyDown(field, { key: "Enter" });
    await view.findByRole("region", { name: "ARSIDER" }, { timeout: 3000 });
    expect(open).toHaveBeenCalledTimes(1);
    expect(onSubmitUrl).not.toHaveBeenCalled();

    type(LINK);
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(onSubmitUrl).toHaveBeenCalledTimes(1));
  });

  test("a field for stations alone asks nobody for shows", async () => {
    const { search } = withServer();
    const { type } = renderSearch({});
    type("arsider");
    await act(() => jest.advanceTimersByTimeAsync(700));
    expect(search).not.toHaveBeenCalled();
  });
});

describe("RadioSearchBar pasted links", () => {
  test("a newer query aborts the pending link and ignores its outcome", async () => {
    const load = deferred<string | null>();
    let signal: AbortSignal | null = null;
    const onSubmitUrl = mock((_url: string, next: AbortSignal) => {
      signal = next;
      return load.promise;
    });
    const { search, type, view } = renderSearch({ onSubmitUrl });

    type(LINK);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onSubmitUrl).toHaveBeenCalledWith(LINK, expect.anything());
    expect((signal as AbortSignal | null)?.aborted).toBe(false);

    type("KEX");
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    await act(async () => {
      load.resolve("Couldn't load that link");
      await load.promise;
    });

    // The stale failure is not shown, and the new query stays.
    expect(view.queryByRole("alert")).toBeNull();
    expect(search.value).toBe("KEX");
  });

  test("searching again to pick a result aborts a link still loading", async () => {
    const load = deferred<string | null>();
    let signal: AbortSignal | null = null;
    const onSelectLocal = mock((_radio: Radio) => undefined);
    const { search, type, view } = renderSearch({
      onSelectLocal,
      onSubmitUrl: (_url, next) => {
        signal = next;
        return load.promise;
      },
    });

    type(LINK);
    fireEvent.keyDown(search, { key: "Enter" });
    type("KEXP");
    fireEvent.click(
      await waitFor(() => view.getByRole("button", { name: "Listen to KEXP" }))
    );

    expect(onSelectLocal).toHaveBeenCalledWith(kexp);
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    await act(async () => {
      load.resolve(null);
      await load.promise;
    });
  });

  test("unmounting aborts a link still loading", async () => {
    const load = deferred<string | null>();
    let signal: AbortSignal | null = null;
    const { search, type, view } = renderSearch({
      onSubmitUrl: (_url, next) => {
        signal = next;
        return load.promise;
      },
    });

    type(LINK);
    fireEvent.keyDown(search, { key: "Enter" });
    expect((signal as AbortSignal | null)?.aborted).toBe(false);
    view.unmount();
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    await act(async () => {
      load.resolve(null);
      await load.promise;
    });
  });

  test("a long tokenized link fits in the search", () => {
    const { search } = renderSearch({
      onSubmitUrl: () => Promise.resolve(null),
    });

    // Signed HLS and share links run past 200 characters; the browser would
    // silently cut the paste at maxLength.
    expect(search.maxLength).toBeGreaterThanOrEqual(2048);
  });

  test("a link that loads clears the search", async () => {
    const { search, type } = renderSearch({
      onSubmitUrl: () => Promise.resolve(null),
    });

    type(LINK);
    await act(async () => {
      fireEvent.keyDown(search, { key: "Enter" });
      await Promise.resolve();
    });

    expect(search.value).toBe("");
  });
});

function directoryCandidate(
  source: StationDiscoveryCandidate["source"],
  name: string
): StationDiscoveryCandidate {
  return {
    key: `${source}:${name}`,
    radio: { name, streamUrl: `https://radio.example/${name}` },
    source,
  };
}

test("IME Enter and legacy composition keycodes preserve the query without playing", async () => {
  const onSelectLocal = mock(noop);
  const { search, type } = renderSearch({ onSelectLocal });
  type("KEXP");
  await waitFor(() =>
    expect(search.getAttribute("aria-activedescendant")).toBeTruthy()
  );
  fireEvent.keyDown(search, { isComposing: true, key: "Enter" });
  fireEvent.keyDown(search, { key: "Enter", keyCode: 229 });
  expect(onSelectLocal).not.toHaveBeenCalled();
  expect(search.value).toBe("KEXP");
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onSelectLocal).toHaveBeenCalledWith(kexp);
});

test("a late directory result preserves the keyboard-selected station identity", async () => {
  const browser = deferred<StationDiscoveryCandidate[]>();
  const garden = directoryCandidate("radio-garden", "Radio Garden");
  browserSearch = () => browser.promise;
  gardenSearch = () => Promise.resolve([garden]);
  const onSelectDiscovered = mock(noop);
  const { search, type, view } = renderSearch({
    onSelectDiscovered,
    radios: [],
  });
  type("radio");
  await waitFor(() =>
    expect(
      view.getByRole("button", { name: "Listen to Radio Garden" })
    ).toBeTruthy()
  );
  act(() => {
    browser.resolve([directoryCandidate("radio-browser", "Radio Browser")]);
  });
  await waitFor(() =>
    expect(
      view.getByRole("button", { name: "Listen to Radio Browser" })
    ).toBeTruthy()
  );
  expect(
    document.getElementById(search.getAttribute("aria-activedescendant") ?? "")
      ?.textContent
  ).toContain("Radio Garden");
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onSelectDiscovered).toHaveBeenCalledWith(garden.radio);
});

test("typing on after the arrow keys starts at the first result again", async () => {
  Object.defineProperty(window.HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: noop,
  });
  const [one, two, old] = ["Jazz One", "Jazz Two", "Jazz Old"].map((name) =>
    directoryCandidate("radio-browser", name)
  );
  browserSearch = (query) =>
    Promise.resolve(
      [query === "jazz o" && old, one, query === "jazz" && two].filter(
        (found) => found !== undefined && found !== false
      )
    );
  const { search, type, view } = renderSearch({ radios: [] });
  const isActive = () =>
    document.getElementById(search.getAttribute("aria-activedescendant") ?? "")
      ?.textContent;
  type("jazz");
  await view.findByRole("button", { name: "Listen to Jazz Two" });
  fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(isActive()).toContain("Jazz Two");
  type("jazz o");
  await view.findByRole("button", { name: "Listen to Jazz Old" });
  expect(isActive()).toContain("Jazz Old");
});

test("the first result stays the active one when the same one is first for a new text", async () => {
  const garden = directoryCandidate("radio-garden", "Radio Garden");
  gardenSearch = () => Promise.resolve([garden]);
  const { search, type, view } = renderSearch({ radios: [] });
  type("radio");
  await view.findByRole("button", { name: "Listen to Radio Garden" });
  const browser = deferred<StationDiscoveryCandidate[]>();
  const asked = deferred<undefined>();
  browserSearch = () => {
    asked.resolve(undefined);
    return browser.promise;
  };
  type("radio g");
  await act(() => jest.advanceTimersByTimeAsync(300));
  await asked.promise;
  act(() => {
    browser.resolve([directoryCandidate("radio-browser", "Radio Gold")]);
  });
  await view.findByRole("button", { name: "Listen to Radio Gold" });
  expect(
    document.getElementById(search.getAttribute("aria-activedescendant") ?? "")
      ?.textContent
  ).toContain("Radio Garden");
});

test.each([
  ["after a typo", ["jazz", "jazz q", "jazz t"], ["Jazz One", "Jazz Two"]],
  [
    "that didn't fit on the list",
    ["jazz", "jazz t"],
    [..."12345678".split("").map((n) => `Jazz ${n}`), "Jazz Two"],
  ],
  [
    "that didn't fit the text",
    ["jazz one", "jazz t"],
    ["Jazz One", "Jazz Two"],
  ],
])(
  "a result left over %s isn't taken for a new one",
  async (_, texts, names) => {
    browserSearch = (query) =>
      Promise.resolve(
        (query === "jazz t" ? ["Jazz Top", "Jazz Two"] : names).map((name) =>
          directoryCandidate("radio-browser", name)
        )
      );
    const { search, type, view } = renderSearch({ radios: [] });
    const [first = "", ...others] = texts;
    type(first);
    await view.findByRole("button", { name: `Listen to ${names[0]}` });
    await waitFor(() => expect(view.queryByText("Searching…")).toBeNull());
    await act(() => jest.advanceTimersByTimeAsync(20));
    for (const text of others) {
      type(text);
    }
    await view.findByRole("button", { name: "Listen to Jazz Top" });
    expect(
      document.getElementById(
        search.getAttribute("aria-activedescendant") ?? ""
      )?.textContent
    ).toContain("Jazz Top");
  }
);

test("mouse selection restores input focus and touch selection avoids opening the keyboard", async () => {
  const { search, type, view } = renderSearch({});
  type("KEXP");
  const button = await waitFor(() =>
    view.getByRole("button", { name: "Listen to KEXP" })
  );
  button.focus();
  fireEvent.click(button);
  expect(document.activeElement).toBe(search);
  type("KEXP");
  const touchButton = await waitFor(() =>
    view.getByRole("button", { name: "Listen to KEXP" })
  );
  const pointer = new dom.window.Event("pointerdown", { bubbles: true });
  Object.defineProperty(pointer, "pointerType", { value: "touch" });
  fireEvent(touchButton, pointer);
  touchButton.focus();
  fireEvent.click(touchButton);
  expect(document.activeElement).not.toBe(search);
});

test("Save is a keyboard-focusable grid action outside any listbox option", async () => {
  const station = directoryCandidate("radio-browser", "Radio Test");
  browserSearch = () => Promise.resolve([station]);
  const save = mock(noop);
  const { search, type, view } = renderSearch({
    onSaveDiscovered: save,
    radios: [],
  });
  type("radio");
  const button = await waitFor(() =>
    view.getByRole("button", { name: "Save Radio Test to collection" })
  );
  expect(search.getAttribute("aria-haspopup")).toBe("grid");
  expect(button.closest('[role="option"]')).toBeNull();
  expect(button.closest('[role="grid"]')).toBeTruthy();
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(save).toHaveBeenCalledWith(station.radio);
  expect(search.value).toBe("radio");
});

test("closing search aborts pending directory requests", async () => {
  let signal: AbortSignal | undefined;
  browserSearch = (_query, options) => {
    ({ signal } = options);
    return new Promise(() => undefined);
  };
  const { type, view } = renderSearch({});
  type("radio");
  await waitFor(() => expect(signal).toBeDefined());
  fireEvent.mouseDown(document.body);
  expect(signal?.aborted).toBe(true);
  expect(view.queryByRole("grid")).toBeNull();
});

test("directory failures preserve local matches, offer retry, and successful empty searches stay empty", async () => {
  browserSearch = () => Promise.reject(new Error("offline"));
  const { search, type, view } = renderSearch({});
  type("KEXP");
  await waitFor(() =>
    expect(
      view.getByRole("button", { name: "Retry station search" })
    ).toBeTruthy()
  );
  expect(view.getByRole("button", { name: "Listen to KEXP" })).toBeTruthy();
  expect(view.getByText("Couldn’t reach the station directory.")).toBeTruthy();
  browserSearch = offline.search;
  fireEvent.click(view.getByRole("button", { name: "Retry station search" }));
  await waitFor(() =>
    expect(
      view.queryByRole("button", { name: "Retry station search" })
    ).toBeNull()
  );
  type("nothing");
  await waitFor(() =>
    expect(
      view.getByText("No stations found", { selector: "div" })
    ).toBeTruthy()
  );
  expect(search.value).toBe("nothing");
});
