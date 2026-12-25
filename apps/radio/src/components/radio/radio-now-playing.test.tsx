import { afterEach, beforeAll, describe, expect, jest, test } from "bun:test";

import {
  environmentManager,
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
  within,
} from "@testing-library/react";
// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";

import type { Radio } from "@/lib/audio";
import {
  radioMetadataKeys,
  radioMetadataRefreshInterval,
} from "@/lib/hooks/use-radio-metadata";
import type { RadioNowPlaying as RadioNowPlayingMetadata } from "@/lib/metadata/types";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://radio.test",
});

class ResizeObserverStub {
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
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  NodeFilter: dom.window.NodeFilter,
  navigator: dom.window.navigator,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  ResizeObserver: ResizeObserverStub,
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

afterEach(cleanup);

let RadioNowPlaying: (typeof import("./radio-now-playing"))["RadioNowPlaying"];
let RadioNowPlayingAnnouncement: (typeof import("./radio-now-playing"))["RadioNowPlayingAnnouncement"];
let NowPlayingPanel: (typeof import("./single/single-player-now-playing"))["NowPlayingPanel"];
let StationNodeBody: (typeof import("./node/station-node"))["StationNodeBody"];
let StationList: (typeof import("./single/single-player-station-list"))["StationList"];
let useRadioMetadata: (typeof import("@/lib/hooks/use-radio-metadata"))["useRadioMetadata"];

beforeAll(async () => {
  ({ RadioNowPlaying, RadioNowPlayingAnnouncement } =
    await import("./radio-now-playing"));
  ({ NowPlayingPanel } = await import("./single/single-player-now-playing"));
  ({ StationNodeBody } = await import("./node/station-node"));
  ({ StationList } = await import("./single/single-player-station-list"));
  ({ useRadioMetadata } = await import("@/lib/hooks/use-radio-metadata"));
});

const metadata: RadioNowPlayingMetadata = {
  album: "Series Name",
  artist: "Host Name",
  artworkUrl: "https://radio.example/current-show.jpg",
  channelName: "Example Radio",
  channelUrl: "https://radio.example/live",
  description: "Current show description.",
  expiresAt: 2000,
  genre: "Ambient",
  images: [{ url: "https://radio.example/current-show.jpg" }],
  isLive: true,
  itemUrl: "https://radio.example/shows/current-show",
  metadataSource: "airtime-live-info",
  rawTitle: "Host Name - Current Show",
  sampledAt: 1000,
  source: "airtime-live-info",
  stationDescription: "Current show description.",
  stationName: "Example Radio",
  streamUrl: "https://radio.example/live",
  title: "Current Show",
};

const noop = () => undefined;
const radio: Radio = {
  description: "Static station description.",
  logoUrl: "https://radio.example/station-logo.jpg",
  metadataConfig: { kind: "icy" },
  name: "Example Radio",
  streamUrl: "https://radio.example/live",
};

test("asks again when the server says that the show can change, in the browser's clock", () => {
  const response = {
    data: metadata,
    ok: true,
    refreshAfterMs: 900_000,
  } as const;
  for (const poll of [true, false]) {
    expect(radioMetadataRefreshInterval(response, 1000, 30_000, { poll })).toBe(
      871_000
    );
    // It ran out while this computer slept.
    expect(
      radioMetadataRefreshInterval(response, 1000, 901_000, { poll })
    ).toBe(30_000);
  }
});

test("asks a station that said nothing again after a minute, or five if it isn't playing", () => {
  const unsupported = {
    error: { code: "RADIO_METADATA_UNSUPPORTED", message: "No source" },
    ok: false,
  } as const;
  const known = { data: metadata, ok: true, refreshAfterMs: 1000 } as const;
  for (const [poll, wait] of [
    [true, 60_000],
    [false, 300_000],
  ] as const) {
    expect(radioMetadataRefreshInterval(unsupported, 0, 0, { poll })).toBe(
      wait
    );
    expect(radioMetadataRefreshInterval(undefined, 0, 0, { poll })).toBe(wait);
    expect(
      radioMetadataRefreshInterval(known, 0, 0, { hasError: true, poll })
    ).toBe(wait);
  }
});

test("gates preview requests and refreshes metadata when polling starts", async () => {
  const client = new QueryClient();
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = Object.assign(
    (input: Parameters<typeof fetch>[0]) => {
      requests.push(String(input));
      return Promise.resolve(Response.json({ data: metadata, ok: true }));
    },
    { preconnect: originalFetch.preconnect }
  );

  try {
    const view = renderHook(
      ({ enabled, poll }) => useRadioMetadata({ enabled, poll, radio }),
      {
        initialProps: { enabled: false, poll: false },
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    );

    expect(requests).toHaveLength(0);
    view.rerender({ enabled: true, poll: false });
    await waitFor(() => expect(requests).toHaveLength(1));
    await waitFor(() => expect(view.result.current.metadata).toEqual(metadata));

    await act(async () => {
      await client.invalidateQueries({
        queryKey: radioMetadataKeys.stream(
          radio.streamUrl,
          radio.metadataConfig
        ),
        refetchType: "none",
      });
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requests).toHaveLength(1);

    view.rerender({ enabled: true, poll: true });
    await waitFor(() => expect(requests).toHaveLength(2));
  } finally {
    act(() => focusManager.setFocused(undefined));
    globalThis.fetch = originalFetch;
    client.clear();
  }
});

test("keeps a fresh preview through playback and refreshes after its deadline", async () => {
  const client = new QueryClient();
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  const requests: string[] = [];
  const servedAt = Date.now();
  let now = servedAt;
  const response = {
    data: { ...metadata, expiresAt: servedAt + 60_000, sampledAt: servedAt },
    ok: true,
    refreshAfterMs: 60_000,
  };
  globalThis.fetch = Object.assign(
    (input: Parameters<typeof fetch>[0]) => {
      requests.push(String(input));
      return Promise.resolve(Response.json(response));
    },
    { preconnect: originalFetch.preconnect }
  );

  try {
    // Keep the fixture and query receipt on the same clock, regardless of latency.
    Date.now = () => now;
    const view = renderHook(({ poll }) => useRadioMetadata({ poll, radio }), {
      initialProps: { poll: false },
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(requests).toHaveLength(1));
    await waitFor(() => expect(view.result.current.metadata).toBeTruthy());
    view.rerender({ poll: true });
    await act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(requests).toHaveLength(1);

    now = servedAt + 59_999;
    await act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(requests).toHaveLength(1);

    now = servedAt + 60_001;
    await act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(requests).toHaveLength(2));
  } finally {
    Date.now = originalNow;
    act(() => focusManager.setFocused(undefined));
    globalThis.fetch = originalFetch;
    client.clear();
  }
});

test.each([
  { background: true, poll: true, requested: 3 },
  { background: true, poll: false, requested: 1 },
  { background: false, poll: true, requested: 1 },
])(
  "in a hidden tab, asks for the next songs only for what plays and shows there: %o",
  async ({ background, poll, requested }) => {
    const client = new QueryClient();
    const originalFetch = globalThis.fetch;
    const realSetImmediate = setImmediate;
    const wasServer = environmentManager.isServer();
    let requests = 0;
    globalThis.fetch = Object.assign(
      () => {
        requests += 1;
        return Promise.resolve(
          Response.json({
            data: { ...metadata, title: `Song ${requests}` },
            ok: true,
            refreshAfterMs: 200_000,
          })
        );
      },
      { preconnect: originalFetch.preconnect }
    );
    // Query loaded before this file's window, and a server doesn't poll.
    environmentManager.setIsServer(() => false);
    jest.useFakeTimers();

    try {
      const view = renderHook(
        () => useRadioMetadata({ background, poll, radio }),
        {
          wrapper: ({ children }) => (
            <QueryClientProvider client={client}>
              {children}
            </QueryClientProvider>
          ),
        }
      );
      // The answer comes on the real clock; the query reports it in a timer.
      const pass = (ms: number) =>
        act(async () => {
          jest.advanceTimersByTime(ms);
          await new Promise((resolve) => realSetImmediate(resolve));
          jest.advanceTimersByTime(1);
        });
      await pass(1);
      act(() => focusManager.setFocused(false));
      await pass(200_001);
      await pass(200_001);
      expect(requests).toBe(requested);
      expect(view.result.current.metadata?.title).toBe(`Song ${requested}`);
    } finally {
      cleanup();
      jest.useRealTimers();
      environmentManager.setIsServer(() => wasServer);
      act(() => focusManager.setFocused(undefined));
      globalThis.fetch = originalFetch;
      client.clear();
    }
  }
);

describe("RadioNowPlaying", () => {
  for (const variant of ["featured", "compact"] as const) {
    test(`shows player genres under the subtitle and full Details in ${variant} mode`, () => {
      const view = render(
        <RadioNowPlaying
          metadata={{
            ...metadata,
            genre: " Art Pop, Downtempo, , Art Pop, R&B / Soul ",
          }}
          radio={radio}
          variant={variant}
        />
      );
      const playerGenres = view.getByRole("list");
      const artworkButton = view.getByRole("button", {
        name: "Details for Current Show",
      });
      expect(artworkButton.contains(playerGenres)).toBe(false);
      expect(
        view
          .getByText("Host Name")
          .parentElement?.parentElement?.contains(playerGenres)
      ).toBe(true);
      const visiblePills = within(playerGenres)
        .getAllByRole("listitem")
        .map((pill) => pill.textContent);
      if (variant === "featured") {
        expect(visiblePills).toEqual(["Art Pop", "Downtempo", "R&B / Soul"]);
        expect(
          view.getByText("Example Radio").parentElement?.nextElementSibling
        ).toBe(view.getByRole("heading", { name: "Current Show" }));
      } else {
        expect(visiblePills).toEqual(["Art Pop", "+22 more genres in Details"]);
      }

      fireEvent.click(
        view.getByRole("button", { name: "Details for Current Show" })
      );
      const details = within(view.getByRole("dialog"));
      const genres = details.getByRole("list");
      const pills = within(genres).getAllByRole("listitem");
      expect(pills.map((pill) => pill.textContent)).toEqual([
        "Art Pop",
        "Downtempo",
        "R&B / Soul",
      ]);
      for (const pill of pills) {
        expect(pill.firstElementChild?.getAttribute("data-slot")).toBe("badge");
      }
      expect(within(genres).queryByRole("button")).toBeNull();
      expect(within(genres).queryByRole("link")).toBeNull();
    });
  }

  for (const genre of [undefined, "", " , , "]) {
    test(`omits empty genre rows for ${JSON.stringify(genre)}`, () => {
      const view = render(
        <RadioNowPlaying
          metadata={{ ...metadata, genre }}
          radio={radio}
          variant="featured"
        />
      );
      expect(view.queryByRole("list")).toBeNull();
      fireEvent.click(
        view.getByRole("button", { name: "Details for Current Show" })
      );
      expect(within(view.getByRole("dialog")).queryByRole("list")).toBeNull();
    });
  }

  for (const variant of ["featured", "compact"] as const) {
    test(`uses the same show identity and details in ${variant} mode`, () => {
      const view = render(
        <RadioNowPlaying metadata={metadata} radio={radio} variant={variant} />
      );

      expect(view.getByRole("heading", { name: "Current Show" })).toBeTruthy();
      expect(view.getByText("Host Name")).toBeTruthy();
      expect(view.getByText("Example Radio")).toBeTruthy();
      expect(view.queryByText("Now playing")).toBeNull();
      expect(view.queryByText("Ready")).toBeNull();
      expect(view.queryByRole("status")).toBeNull();
      const detailsButton = view.getByRole("button", {
        name: "Details for Current Show",
      });
      expect(view.queryByText("Details")).toBeNull();
      expect(
        within(detailsButton).getByRole("img", { name: "Current Show artwork" })
      ).toBeTruthy();
      expect(detailsButton.getAttribute("title")).toBe(
        "View details for Current Show"
      );
      expect(view.queryByText("Current show description.")).toBeNull();
      expect(
        view.getByRole("link", { name: "Current Show" }).getAttribute("href")
      ).toBe(metadata.itemUrl ?? null);

      fireEvent.click(
        view.getByRole("button", { name: "Details for Current Show" })
      );
      const details = within(
        view.getByRole("dialog", { name: "Current Show" })
      );
      expect(details.getByText("Series Name")).toBeTruthy();
      expect(details.getByText("Ambient")).toBeTruthy();
      expect(details.getByText("Current show description.")).toBeTruthy();
      expect(
        details
          .getByRole("link", { name: "Open source page" })
          .getAttribute("href")
      ).toBe(metadata.itemUrl ?? null);
    });
  }

  test("a long name in the middle leaves room for the note beside it", async () => {
    const long = { ...radio, name: "Radio Universidad Nacional ".repeat(5) };
    const view = render(
      <RadioNowPlaying
        isLoading
        metadata={metadata}
        radio={long}
        variant="featured"
      />
    );
    const name = () => view.getByTitle(long.name.trim(), { exact: false });
    expect(name().className).not.toContain("max-w");
    await act(() => Bun.sleep(320));
    // The note hangs out of the line there, so the name must end before the panel does.
    expect(view.getByRole("status").className).toContain("lg:w-0");
    expect(name().className).toContain("lg:max-w-[calc(100%-13rem)]");
  });

  for (const variant of ["featured", "compact"] as const) {
    for (const nowPlaying of [metadata, null]) {
      test(`shows only a transient connection status in ${variant} mode ${nowPlaying ? "with" : "without"} metadata`, async () => {
        const view = render(
          <RadioNowPlaying
            isLoading={true}
            metadata={nowPlaying}
            radio={radio}
            variant={variant}
          />
        );
        // A quick start doesn't flicker.
        expect(view.queryByRole("status")).toBeNull();
        await act(() => Bun.sleep(320));
        expect(view.getByRole("status").textContent).toBe("Connecting…");
        expect(
          view.getByRole("heading", { name: nowPlaying?.title ?? radio.name })
        ).toBeTruthy();
        view.rerender(
          <RadioNowPlaying
            isLoading={false}
            metadata={nowPlaying}
            radio={radio}
            variant={variant}
          />
        );
        expect(view.queryByRole("status")).toBeNull();
        expect(view.queryByText("Now playing")).toBeNull();
        expect(view.queryByText("Ready")).toBeNull();
      });
    }
  }

  for (const variant of ["featured", "compact"] as const) {
    test(`says why it doesn't play in the place of its small line in ${variant} mode`, () => {
      const words = "Couldn't reach it. Press Play again.";
      const card = (error: string | null, isLoading = false) => (
        <RadioNowPlaying
          error={error}
          isLoading={isLoading}
          metadata={metadata}
          radio={radio}
          variant={variant}
        />
      );
      const view = render(card(words));
      expect(view.getByRole("status").textContent).toBe(words);
      expect(view.queryByText("Example Radio")).toBeNull();
      expect(view.getByRole("heading", { name: "Current Show" })).toBeTruthy();
      // The next try takes it back.
      view.rerender(card(words, true));
      expect(view.queryByRole("status")).toBeNull();
      expect(view.getByText("Example Radio")).toBeTruthy();
    });
  }

  test("falls back to station identity without inventing current show data", () => {
    const view = render(<RadioNowPlaying radio={radio} />);
    expect(view.getByRole("heading", { name: "Example Radio" })).toBeTruthy();
    expect(view.queryByText("Ready")).toBeNull();
    expect(
      view.getAllByRole("heading", { name: "Example Radio" })
    ).toHaveLength(1);
    expect(view.container.querySelector("section p")).toBeNull();
    expect(view.queryByRole("link")).toBeNull();
    fireEvent.click(
      view.getByRole("button", { name: "Details for Example Radio" })
    );
    expect(view.getByText("Static station description.")).toBeTruthy();
  });

  test("labels show copy neutrally and keeps separate station information", () => {
    const view = render(
      <RadioNowPlaying
        metadata={{ ...metadata, bitrate: 192 }}
        radio={{
          ...radio,
          countryTitle: "Germany",
          placeTitle: "Berlin",
          streamFormat: "hls",
          websiteUrl: "https://radio.example/",
        }}
      />
    );
    fireEvent.click(
      view.getByRole("button", { name: "Details for Current Show" })
    );
    const details = within(view.getByRole("dialog"));
    expect(details.getByRole("heading", { name: "Description" })).toBeTruthy();
    expect(
      details.getByRole("heading", { level: 3, name: "Example Radio" })
    ).toBeTruthy();
    expect(details.getByText("Current show description.")).toBeTruthy();
    expect(details.getByText("Static station description.")).toBeTruthy();
    expect(details.getByText("Berlin, Germany")).toBeTruthy();
    const stationLink = details.getByRole("link", { name: "Station website" });
    expect(stationLink.getAttribute("href")).toBe("https://radio.example/");
    expect(stationLink.getAttribute("target")).toBe("_blank");
    expect(stationLink.getAttribute("rel")).toBe("noopener noreferrer");
    expect(
      details
        .getByText("Stream information")
        .parentElement?.hasAttribute("open")
    ).toBe(false);
    expect(details.getByText("192 kbps")).toBeTruthy();
    expect(details.getByText("HLS")).toBeTruthy();
    expect(details.getAllByText(radio.streamUrl).length).toBeGreaterThan(0);
    expect(details.getByText("airtime-live-info")).toBeTruthy();
    expect(
      details.getByText(new Date(metadata.sampledAt).toLocaleString())
    ).toBeTruthy();
  });

  for (const identity of [
    { artist: "Track Artist", title: "Track Title" },
    { artist: "Track Artist", title: undefined },
    { artist: undefined, title: undefined },
  ]) {
    test(`labels provider station copy neutrally with identity ${JSON.stringify(identity)}`, () => {
      const description = "Independent community radio broadcasting worldwide.";
      const view = render(
        <RadioNowPlaying
          metadata={{
            ...metadata,
            ...identity,
            description,
          }}
          radio={radio}
        />
      );
      fireEvent.click(
        view.getByRole("button", {
          name: `Details for ${identity.title ?? identity.artist ?? radio.name}`,
        })
      );
      const details = within(view.getByRole("dialog"));
      expect(
        details.getByRole("heading", { name: "Description" })
      ).toBeTruthy();
      expect(details.getByText(description)).toBeTruthy();
      expect(details.getByText("Static station description.")).toBeTruthy();
      expect(
        details.queryByRole("heading", { name: "About this broadcast" })
      ).toBeNull();
    });
  }

  for (const description of [undefined, "", " \n "]) {
    test(`omits empty provider description ${JSON.stringify(description)}`, () => {
      const view = render(
        <RadioNowPlaying
          metadata={{ ...metadata, description }}
          radio={radio}
        />
      );
      fireEvent.click(
        view.getByRole("button", { name: "Details for Current Show" })
      );
      const details = within(view.getByRole("dialog"));
      expect(
        details.queryByRole("heading", { name: "Description" })
      ).toBeNull();
      expect(details.getByText("Static station description.")).toBeTruthy();
    });
  }

  test("does not repeat identical descriptions or render unsafe station links", () => {
    const view = render(
      <RadioNowPlaying
        metadata={{
          ...metadata,
          description: "  Static station description. \n",
        }}
        radio={{ ...radio, websiteUrl: "javascript:alert(1)" }}
      />
    );
    fireEvent.click(
      view.getByRole("button", { name: "Details for Current Show" })
    );
    const details = within(view.getByRole("dialog"));
    expect(details.getAllByText("Static station description.")).toHaveLength(1);
    expect(details.queryByRole("heading", { name: "Description" })).toBeNull();
    expect(details.queryByRole("link", { name: "Station website" })).toBeNull();
  });

  test("Single shows where a past show is and whose it is, and a station no place", () => {
    const episode: Radio = {
      description: "ARSIDER",
      name: "ROL",
      platformMetadata: {
        duration: 3600,
        itemType: "episode",
        platform: "radio-shows",
        url: "https://radioblackout.org/podcast/rol/",
      },
      streamUrl: "https://radio.example/rol.mp3",
    };
    const panel = (shown: Radio) => (
      <NowPlayingPanel
        error={null}
        isLoading={false}
        isMuted={false}
        isPlaying={false}
        onMuteToggle={noop}
        onPlayPause={noop}
        onSeek={noop}
        onVolumeChange={noop}
        radio={shown}
        soundId={null}
        volume={1}
      />
    );
    const view = render(panel(episode));
    expect(view.getByRole("slider", { name: "Seek position" })).toBeTruthy();
    expect(view.getByText("60:00")).toBeTruthy();
    expect(view.getByText("ARSIDER")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Details for ROL" }));
    const details = within(view.getByRole("dialog"));
    expect(details.queryByText(/station/i)).toBeNull();
    fireEvent.click(details.getByRole("button", { name: "Close" }));
    view.rerender(panel(radio));
    expect(view.queryByRole("slider", { name: "Seek position" })).toBeNull();
  });

  test("recovers from a failed artwork URL when the show changes", async () => {
    const view = render(<RadioNowPlaying metadata={metadata} radio={radio} />);
    fireEvent.error(view.getByRole("img", { name: "Current Show artwork" }));
    expect(
      view.getByRole("img", { name: "Example Radio logo" }).getAttribute("src")
    ).toBe(radio.logoUrl ?? null);
    view.rerender(
      <RadioNowPlaying
        metadata={{
          ...metadata,
          images: [{ url: "https://radio.example/next.jpg" }],
        }}
        radio={radio}
      />
    );
    await act(() => Promise.resolve());
    expect(
      view
        .getByRole("img", { name: "Current Show artwork" })
        .getAttribute("src")
    ).toBe("https://radio.example/next.jpg");
  });

  test("a show keeps its name and its cover until the next cover is there", async () => {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    Object.defineProperty(dom.window.HTMLImageElement.prototype, "decode", {
      configurable: true,
      value: () => promise,
    });
    try {
      const view = render(
        <RadioNowPlaying metadata={metadata} radio={radio} />
      );
      const next = {
        ...metadata,
        images: [{ url: "https://radio.example/2" }],
        title: "Next Show",
      };
      const heading = () => view.getByRole("heading").textContent;
      view.rerender(<RadioNowPlaying metadata={next} radio={radio} />);
      expect(heading()).toBe("Current Show");
      expect(view.queryByRole("img", { name: "Next Show artwork" })).toBeNull();
      // Another station doesn't wait.
      const other = { ...radio, name: "Other", publicId: "other" };
      view.rerender(<RadioNowPlaying metadata={next} radio={other} />);
      expect(heading()).toBe("Next Show");
      view.rerender(<RadioNowPlaying metadata={metadata} radio={other} />);
      expect(heading()).toBe("Next Show");
      await act(async () => {
        resolve(undefined);
        await promise;
      });
      expect(heading()).toBe("Current Show");
    } finally {
      Reflect.deleteProperty(dom.window.HTMLImageElement.prototype, "decode");
    }
  });

  test("opens details from the fallback artwork when no image is available", () => {
    const view = render(
      <RadioNowPlaying radio={{ ...radio, logoUrl: undefined }} />
    );
    const trigger = view.getByRole("button", {
      name: "Details for Example Radio",
    });
    expect(trigger.getAttribute("type")).toBe("button");
    expect(view.queryByText("Details")).toBeNull();
    fireEvent.click(trigger);
    expect(view.getByRole("dialog", { name: "Example Radio" })).toBeTruthy();
    expect(view.getByText("Static station description.")).toBeTruthy();
  });

  test("keeps complete long text in Details without inventing a missing link", () => {
    const title =
      "A very long broadcast title with many guests and recordings ".repeat(4);
    const description =
      "A complete episode description that must remain readable. ".repeat(30);
    const view = render(
      <RadioNowPlaying
        metadata={{
          ...metadata,
          description,
          images: undefined,
          itemUrl: undefined,
          title,
        }}
        radio={radio}
      />
    );
    expect(view.queryByRole("link")).toBeNull();
    expect(view.getByRole("heading").textContent).toBe(title);
    fireEvent.click(
      view.getByRole("button", { name: `Details for ${title.trim()}` })
    );
    const details = within(view.getByRole("dialog"));
    expect(details.getByRole("heading", { level: 2 }).textContent).toBe(title);
    expect(details.getByText(description.trim()).textContent).toBe(
      description.trim()
    );
  });

  test("makes show details available from the Single player", () => {
    const view = render(
      <NowPlayingPanel
        error={null}
        isLoading={false}
        isMuted={false}
        isPlaying={true}
        metadata={metadata}
        onMuteToggle={noop}
        onPlayPause={noop}
        onSeek={noop}
        onVolumeChange={noop}
        radio={radio}
        soundId={null}
        volume={1}
      />
    );

    expect(
      view
        .getByRole("img", { name: "Current Show artwork" })
        .getAttribute("src")
    ).toBe("https://radio.example/current-show.jpg");
    expect(
      view.getByRole("heading", { level: 2, name: "Current Show" })
    ).toBeTruthy();
    expect(view.queryByText("Static station description.")).toBeNull();
    fireEvent.click(
      view.getByRole("button", { name: "Details for Current Show" })
    );
    expect(view.getByText("Current show description.")).toBeTruthy();
  });

  test("previews current metadata and full details from the Single station list", () => {
    const listedRadio = { ...radio, id: "example-radio" };
    const client = new QueryClient();
    client.setQueryData(
      radioMetadataKeys.stream(radio.streamUrl, radio.metadataConfig),
      {
        data: metadata,
        ok: true,
      }
    );
    const view = render(
      <QueryClientProvider client={client}>
        <StationList
          currentRadioId={listedRadio.id}
          isPlaying={false}
          onDelete={noop}
          onEdit={noop}
          onSave={noop}
          onSelect={noop}
          onToggle={noop}
          onTogglePlayPause={noop}
          radios={[listedRadio]}
          searchBar={null}
          sessionRadios={[]}
          soundId={null}
        />
      </QueryClientProvider>
    );

    expect(
      view.getByTitle(
        "Now playing on Example Radio: Current Show · Host Name, Ambient"
      ).textContent
    ).toBe("Current Show · Host NameAmbient");
    fireEvent.click(
      view.getByRole("button", { name: "Details for Current Show" })
    );
    expect(view.getByRole("dialog", { name: "Current Show" })).toBeTruthy();
    expect(view.getByText("Current show description.")).toBeTruthy();
  });

  test("makes the same show details available from an idle Station node", () => {
    const client = new QueryClient();
    client.setQueryData(
      radioMetadataKeys.stream(radio.streamUrl, radio.metadataConfig),
      {
        data: metadata,
        ok: true,
      }
    );
    const view = render(
      <QueryClientProvider client={client}>
        <StationNodeBody
          error={null}
          isLoading={false}
          isPlaying={false}
          muted
          onSelectDiscovered={noop}
          onSelectLocal={noop}
          onToggleMute={noop}
          onTogglePlayPause={noop}
          onVolumeChange={noop}
          radio={radio}
          radios={[radio]}
          volume={0}
        />
      </QueryClientProvider>
    );
    expect(view.getByRole("heading", { name: "Current Show" })).toBeTruthy();
    expect(view.container.querySelector("[aria-live]")).toBeNull();
    fireEvent.click(
      view.getByRole("button", { name: "Details for Current Show" })
    );
    expect(view.getByText("Current show description.")).toBeTruthy();
  });
});

test("offscreen previews retain cached metadata, stop scheduled refreshes, and refresh stale data on re-entry", async () => {
  const client = new QueryClient();
  const originalFetch = globalThis.fetch;
  const requests: RequestInit[] = [];
  globalThis.fetch = Object.assign(
    (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      requests.push(init ?? {});
      return Promise.resolve(
        Response.json({ data: metadata, ok: true, refreshAfterMs: 0 })
      );
    },
    { preconnect: originalFetch.preconnect }
  );
  try {
    const view = renderHook(
      ({ visible }) =>
        useRadioMetadata({ enabled: true, poll: false, radio, visible }),
      {
        initialProps: { visible: true },
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    );
    await waitFor(() => expect(view.result.current.metadata).toBeTruthy());
    expect(requests).toHaveLength(1);
    view.rerender({ visible: false });
    expect(view.result.current.metadata).toEqual(metadata);
    const [query] = client.getQueryCache().getAll();
    const observer = query?.observers[0];
    if (!(observer && query)) {
      throw new Error("Missing preview observer");
    }
    const interval = observer.options.refetchInterval;
    expect(typeof interval === "function" ? interval(query) : interval).toBe(
      false
    );
    await act(async () => {
      await client.invalidateQueries({ refetchType: "none" });
    });
    expect(requests).toHaveLength(1);
    view.rerender({ visible: true });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[0]?.signal).toBeInstanceOf(AbortSignal);
    view.unmount();
  } finally {
    globalThis.fetch = originalFetch;
    client.clear();
  }
});

test("unmounting a metadata request aborts its network signal", async () => {
  const originalFetch = globalThis.fetch;
  let signal: AbortSignal | null | undefined;
  const client = new QueryClient();
  globalThis.fetch = Object.assign(
    (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      signal = init?.signal;
      return new Promise<Response>((_resolve, reject) =>
        signal?.addEventListener("abort", () => reject(signal?.reason), {
          once: true,
        })
      );
    },
    { preconnect: originalFetch.preconnect }
  );
  try {
    const view = renderHook(() => useRadioMetadata({ poll: true, radio }), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(signal).toBeDefined());
    view.unmount();
    expect(signal?.aborted).toBe(true);
    expect(client.getQueryCache().getAll()[0]?.state.error).toBeNull();
  } finally {
    globalThis.fetch = originalFetch;
    client.clear();
  }
});

test("players stay silent unless they opt in to announcing", () => {
  const view = render(
    <>
      <RadioNowPlaying metadata={metadata} radio={radio} />
      <RadioNowPlaying
        metadata={{ ...metadata, title: "Other Show" }}
        radio={{ ...radio, name: "Other Radio" }}
      />
    </>
  );
  expect(view.container.querySelector("[aria-live]")).toBeNull();
  view.rerender(<RadioNowPlaying announce metadata={metadata} radio={radio} />);
  expect(
    view.container.querySelector('[aria-live="polite"]')?.textContent
  ).toBe("Example Radio — Current Show — Host Name");
});

test("Single's announcement ignores metadata-only polls and announces station and track changes", () => {
  const view = render(
    <RadioNowPlayingAnnouncement metadata={metadata} radio={radio} />
  );
  const live = view.container.querySelector('[aria-live="polite"]');
  expect(live?.getAttribute("aria-atomic")).toBe("true");
  expect(live?.textContent).toBe("Example Radio — Current Show — Host Name");
  expect(live?.querySelector("a, img")).toBeNull();
  const observer = new MutationObserver(() => undefined);
  if (!live) {
    throw new Error("Missing announcement");
  }
  observer.observe(live, {
    characterData: true,
    childList: true,
    subtree: true,
  });
  view.rerender(
    <RadioNowPlayingAnnouncement
      metadata={{ ...metadata, sampledAt: metadata.sampledAt + 1 }}
      radio={radio}
    />
  );
  expect(observer.takeRecords()).toHaveLength(0);
  view.rerender(
    <RadioNowPlayingAnnouncement
      metadata={{ ...metadata, title: "Next Show" }}
      radio={radio}
    />
  );
  expect(live.textContent).toBe("Example Radio — Next Show — Host Name");
  view.rerender(
    <RadioNowPlayingAnnouncement
      metadata={null}
      radio={{ ...radio, name: "Other Radio" }}
    />
  );
  expect(live.textContent).toBe("Other Radio");
  observer.disconnect();
});

test("Single shows buffering distinctly and its connecting transport remains cancellable", async () => {
  let clicks = 0;
  const props = {
    error: null,
    isMuted: false,
    isPlaying: true,
    onMuteToggle: noop,
    onPlayPause: () => {
      clicks += 1;
    },
    onSeek: noop,
    onVolumeChange: noop,
    radio,
    soundId: null,
    volume: 1,
  };
  const view = render(<NowPlayingPanel {...props} isLoading={true} />);
  await act(() => Bun.sleep(320));
  const cancel = view.getByRole("button", { name: "Cancel" });
  expect(cancel.getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(cancel);
  expect(clicks).toBe(1);
  view.rerender(
    <NowPlayingPanel
      {...props}
      isBuffering={true}
      isLoading={false}
      isPlaying={false}
    />
  );
  expect(view.getByRole("status").textContent).toBe("Buffering…");
  fireEvent.click(view.getByRole("button", { name: "Pause" }));
  expect(clicks).toBe(2);
  expect(view.container.querySelector('[aria-live="polite"]')).toBeNull();
  const { PlayPauseButton } = await import("@avoid.quest/ui");
  view.rerender(
    <PlayPauseButton isLoading isPlaying={false} onClick={props.onPlayPause} />
  );
  fireEvent.click(view.getByRole("button", { name: "Loading" }));
  expect(clicks).toBe(2);
});

test("one of Radio's own stations has its logo on a square", async () => {
  const { RadioLogo } = await import("./radio-logo");
  const { radios } = await import("@/lib/const");
  const [own] = radios;
  const view = render(<RadioLogo logoUrl={own?.logoUrl} name="Test" />);
  expect(view.getByRole("img", { name: "Test logo" }).getAttribute("src")).toBe(
    `/station-logos/${own?.publicId}.png`
  );
});

test("logo and editable audio previews recover when their failed URLs are corrected", async () => {
  const { RadioLogo } = await import("./radio-logo");
  const { RadioFieldPreview } = await import("../settings/radio-field-preview");
  const view = render(
    <RadioLogo logoUrl="https://radio.example/broken.png" name="Test" />
  );
  const logo = view.getByRole("img", { name: "Test logo" });
  expect(logo.getAttribute("loading")).toBe("lazy");
  expect(logo.getAttribute("decoding")).toBe("async");
  fireEvent.error(logo);
  expect(view.queryByRole("img", { name: "Test logo" })).toBeNull();
  view.rerender(
    <RadioLogo logoUrl="https://radio.example/fixed.png" name="Test" />
  );
  expect(view.getByRole("img", { name: "Test logo" }).getAttribute("src")).toBe(
    "https://radio.example/fixed.png"
  );
  view.rerender(
    <RadioFieldPreview
      field="streamUrl"
      radioName="Test"
      value="https://radio.example/broken.mp3"
    />
  );
  const audio = view.container.querySelector("audio");
  if (!audio) {
    throw new Error("Missing audio preview");
  }
  fireEvent.error(audio);
  expect(view.getByText("Couldn't load")).toBeTruthy();
  view.rerender(
    <RadioFieldPreview
      field="streamUrl"
      radioName="Test"
      value="https://radio.example/typing"
    />
  );
  expect(view.container.querySelector("audio")).toBeNull();
  view.rerender(
    <RadioFieldPreview
      field="streamUrl"
      radioName="Test"
      value="https://radio.example/fixed.mp3"
    />
  );
  await waitFor(() =>
    expect(view.container.querySelector("audio")?.getAttribute("src")).toBe(
      "https://radio.example/fixed.mp3"
    )
  );
});

test("viewport tracking keeps the entry latch while reporting current visibility", async () => {
  const { useHasEnteredViewport } =
    await import("@/lib/hooks/use-has-entered-viewport");
  const original = globalThis.IntersectionObserver;
  let notify:
    | ((entries: Pick<IntersectionObserverEntry, "isIntersecting">[]) => void)
    | undefined;
  Object.defineProperty(globalThis, "IntersectionObserver", {
    configurable: true,
    value: class {
      constructor(callback: typeof notify) {
        notify = callback;
      }
      observe() {
        /* JSDOM has no layout. */
      }
      disconnect() {
        /* Nothing to release in this stub. */
      }
    },
    writable: true,
  });
  try {
    const view = renderHook(() => useHasEnteredViewport<HTMLDivElement>());
    act(() => view.result.current.elementRef(document.createElement("div")));
    expect(view.result.current.hasEnteredViewport).toBe(false);
    act(() => notify?.([{ isIntersecting: true }]));
    expect(view.result.current.hasEnteredViewport).toBe(true);
    expect(view.result.current.isVisible).toBe(true);
    act(() => notify?.([{ isIntersecting: false }]));
    expect(view.result.current.hasEnteredViewport).toBe(true);
    expect(view.result.current.isVisible).toBe(false);
    view.unmount();
  } finally {
    globalThis.IntersectionObserver = original;
  }
});
