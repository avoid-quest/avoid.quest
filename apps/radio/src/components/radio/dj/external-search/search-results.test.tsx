import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import { AppError, fromProblemError } from "@avoid.quest/error";
// biome-ignore lint/performance/noNamespaceImport: exercise the real reporting pipeline with a transport spy
import * as Sentry from "@sentry/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";
import { act } from "react";
import type { ReactNode } from "react";

import type { Radio } from "@/lib/audio";
import type { LoadPlatformItemResult } from "@/lib/platform-item-loader";
import type { UnifiedSearchResult } from "@/lib/platform-types";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://radio.test",
});
dom.window.Element.prototype.getAnimations = () => [];

for (const [key, value] of Object.entries({
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  document: dom.window.document,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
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

const handleLoad = () => undefined;
const SEARCH_RESULTS: UnifiedSearchResult[] = [
  {
    artist: "DJ Test",
    duration: 95,
    id: "track-1",
    platform: "youtube",
    title: "Track One",
    type: "track",
    url: "https://youtube.com/watch?v=track-1",
  },
];
const NEXT_RESULT: UnifiedSearchResult = {
  artist: "DJ Next",
  id: "track-2",
  platform: "soundcloud",
  title: "Track Two",
  type: "track",
  url: "https://soundcloud.com/artist/track-2",
};
const ABANDONED_RADIO: Radio = {
  name: "Abandoned track",
  streamUrl: "https://audio.example/abandoned.mp3",
};
const NEXT_RADIO: Radio = {
  name: "Next track",
  streamUrl: "https://audio.example/next.mp3",
};
const ABANDONED_PICK_CONTEXTS = [
  {
    error: null,
    name: "starting another search",
    nextResults: SEARCH_RESULTS,
    results: [],
  },
  {
    error: null,
    name: "replacing platform results",
    nextResults: [NEXT_RESULT],
    results: [NEXT_RESULT],
  },
  {
    error: "Search unavailable",
    name: "a search failure",
    nextResults: [NEXT_RESULT],
    results: SEARCH_RESULTS,
  },
];

function deferredLoad() {
  let resolve = (_value: LoadPlatformItemResult): void => undefined;
  const promise = new Promise<LoadPlatformItemResult>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

let queryClient: QueryClient;
let platformItemLoader: typeof import("@/lib/platform-item-loader");
let loadPlatformItemMock: ReturnType<
  typeof spyOn<typeof platformItemLoader, "loadPlatformItem">
>;
let enabledMock: ReturnType<typeof spyOn<typeof Sentry, "isEnabled">>;
let captureExceptionMock: ReturnType<
  typeof spyOn<typeof Sentry, "captureException">
>;
let capturedMode: string | undefined;

function QueryProvider({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

let SearchResults: (typeof import("./search-results"))["SearchResults"];

beforeAll(async () => {
  platformItemLoader = await import("@/lib/platform-item-loader");
  ({ SearchResults } = await import("./search-results"));
});

beforeEach(() => {
  queryClient = new QueryClient();
  loadPlatformItemMock = spyOn(platformItemLoader, "loadPlatformItem");
  capturedMode = undefined;
  enabledMock = spyOn(Sentry, "isEnabled").mockReturnValue(true);
  captureExceptionMock = spyOn(Sentry, "captureException").mockImplementation(
    () => {
      const { mode } = Sentry.getCurrentScope().getScopeData().tags;
      capturedMode = typeof mode === "string" ? mode : undefined;
      return "1234567890abcdef1234567890abcdef";
    }
  );
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  loadPlatformItemMock.mockRestore();
  captureExceptionMock.mockRestore();
  enabledMock.mockRestore();
});

describe("SearchResults", () => {
  test.each([
    { code: "DJ_TRACK_RESOLUTION_FAILED", message: "Playlist unavailable" },
    {
      code: "YOUTUBE_CLIENT_RESOLUTION_FAILED",
      message: "Every configured YouTube provider failed",
    },
  ])(
    "shows $code inline and reports the failed selection",
    async ({ code, message }) => {
      loadPlatformItemMock.mockResolvedValue({
        code,
        error: message,
        success: false,
      });
      const view = render(
        <SearchResults
          error={null}
          mode="node"
          onLoad={handleLoad}
          results={SEARCH_RESULTS}
        />,
        { wrapper: QueryProvider }
      );

      await act(async () => {
        fireEvent.click(view.getByRole("button"));
        await Promise.resolve();
      });

      expect(loadPlatformItemMock.mock.calls[0]?.[0]).toBe(
        "https://youtube.com/watch?v=track-1"
      );

      await waitFor(() => {
        expect(view.getByText(message)).toBeTruthy();
      });
      expect((view.getByRole("button") as HTMLButtonElement).disabled).toBe(
        false
      );
      expect(captureExceptionMock).toHaveBeenCalledTimes(1);
      expect(capturedMode).toBe("node");
    }
  );

  test.each([
    {
      cause: fromProblemError({
        category: "dependency",
        code: "PROVIDER_FAILED",
        expected: false,
        message: "Provider unavailable",
        reportingHandled: true,
        requestId: "request-1",
        status: 502,
      }),
      name: "server-owned failures",
    },
    {
      cause: new AppError({
        category: "validation",
        code: "INVALID_URL",
        safeMessage: "Unsupported URL",
      }),
      name: "expected invalid input",
    },
  ])("shows $name inline without a duplicate report", async ({ cause }) => {
    loadPlatformItemMock.mockResolvedValue({
      cause,
      code: cause.code,
      error: cause.message,
      success: false,
    });
    const view = render(
      <SearchResults
        error={null}
        onLoad={handleLoad}
        results={SEARCH_RESULTS}
      />,
      { wrapper: QueryProvider }
    );
    await act(async () => {
      fireEvent.click(view.getByRole("button"));
      await Promise.resolve();
    });
    await waitFor(() => expect(view.getByText(cause.message)).toBeTruthy());
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  test.each(ABANDONED_PICK_CONTEXTS)(
    "unlocks results after $name abandons a pending pick",
    async (context) => {
      const abandoned = deferredLoad();
      const next = deferredLoad();
      loadPlatformItemMock
        .mockImplementationOnce(() => abandoned.promise)
        .mockImplementationOnce(() => next.promise);
      const onLoad = mock((_radio: Radio) => undefined);
      const view = render(
        <SearchResults error={null} onLoad={onLoad} results={SEARCH_RESULTS} />,
        { wrapper: QueryProvider }
      );

      await act(async () => {
        fireEvent.click(view.getByRole("button"));
        await Promise.resolve();
      });
      expect((view.getByRole("button") as HTMLButtonElement).disabled).toBe(
        true
      );

      view.rerender(
        <SearchResults
          error={context.error}
          onLoad={onLoad}
          results={context.results}
        />
      );
      view.rerender(
        <SearchResults
          error={null}
          onLoad={onLoad}
          results={context.nextResults}
        />
      );
      expect((view.getByRole("button") as HTMLButtonElement).disabled).toBe(
        false
      );

      await act(async () => {
        fireEvent.click(view.getByRole("button"));
        await Promise.resolve();
      });
      expect(loadPlatformItemMock).toHaveBeenCalledTimes(2);

      await act(async () => {
        abandoned.resolve({ radio: ABANDONED_RADIO, success: true });
        await abandoned.promise;
      });
      await waitFor(() => {
        expect(queryClient.getMutationCache().getAll()[0]?.state.status).toBe(
          "success"
        );
      });
      expect(onLoad).not.toHaveBeenCalled();
      expect((view.getByRole("button") as HTMLButtonElement).disabled).toBe(
        true
      );

      await act(async () => {
        next.resolve({ radio: NEXT_RADIO, success: true });
        await next.promise;
      });
      await waitFor(() => {
        expect(onLoad).toHaveBeenCalledTimes(1);
        expect(onLoad).toHaveBeenCalledWith(NEXT_RADIO);
      });
      expect((view.getByRole("button") as HTMLButtonElement).disabled).toBe(
        false
      );
    }
  );
});

test("a verified directory result loads its prepared radio without resolving a track URL", () => {
  const onLoad = mock(() => undefined);
  const station: Radio = {
    id: "rb-station",
    name: "Ambient station",
    streamUrl: "https://radio.example/live.mp3",
  };
  const view = render(
    <SearchResults
      error={null}
      onLoad={onLoad}
      results={[
        {
          artist: "Rome",
          id: "rb-station",
          platform: "radio-browser",
          radio: station,
          title: station.name,
          type: "station",
          url: station.streamUrl,
        },
      ]}
    />,
    { wrapper: QueryProvider }
  );
  fireEvent.click(
    view.getByRole("button", { name: "RB Ambient station Rome · station" })
  );
  expect(onLoad).toHaveBeenCalledWith(station);
  expect(loadPlatformItemMock).not.toHaveBeenCalled();
});

test("a cover loads once its row is on the screen, and is dropped with it", () => {
  const before = Object.getOwnPropertyDescriptor(
    globalThis,
    "IntersectionObserver"
  );
  let show: (entries: { isIntersecting: boolean }[]) => void = () => undefined;
  class Observer {
    constructor(tell: typeof show) {
      show = tell;
    }
    disconnect() {
      /* Nothing is watched. */
    }
    observe() {
      /* The test says what is on the screen. */
    }
  }
  Object.defineProperty(globalThis, "IntersectionObserver", {
    configurable: true,
    value: Observer,
    writable: true,
  });
  try {
    const thumbnail = "https://images.example/track.jpg";
    const view = render(
      <SearchResults
        error={null}
        onLoad={handleLoad}
        results={[{ ...NEXT_RESULT, thumbnail }]}
      />,
      { wrapper: QueryProvider }
    );
    expect(view.container.querySelector("img")).toBeNull();
    act(() => show([{ isIntersecting: true }]));
    const cover = view.container.querySelector("img");
    expect(cover?.getAttribute("src")).toBe(thumbnail);
    view.unmount();
    // The browser stops loading it, so that the station can send the sound.
    expect(cover?.getAttribute("src")).toBeNull();
  } finally {
    if (before) {
      Object.defineProperty(globalThis, "IntersectionObserver", before);
    } else {
      Reflect.deleteProperty(globalThis, "IntersectionObserver");
    }
  }
});

test.each([false, true])(
  "keeps result loading locked through async source preparation (prepared=%s)",
  async (prepared) => {
    const preparation = Promise.withResolvers<void>();
    const onLoad = mock(() => preparation.promise);
    loadPlatformItemMock.mockResolvedValue({
      radio: NEXT_RADIO,
      success: true,
    });
    const [first] = SEARCH_RESULTS;
    if (!first) {
      throw new Error("Missing search fixture");
    }
    const result = {
      ...first,
      thumbnail: "https://images.example/track.jpg",
      ...(prepared ? { radio: NEXT_RADIO } : {}),
    };
    const view = render(
      <SearchResults error={null} onLoad={onLoad} results={[result]} />,
      { wrapper: QueryProvider }
    );
    await act(async () => {
      fireEvent.click(view.getByRole("button"));
      await Promise.resolve();
    });
    await waitFor(() => expect(onLoad).toHaveBeenCalledTimes(1));
    expect((view.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      preparation.resolve();
      await preparation.promise;
    });
    expect((view.getByRole("button") as HTMLButtonElement).disabled).toBe(
      false
    );
  }
);

test("an unmounted result's preparation cannot unlock the newer pick", async () => {
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const onLoad = mock(() => first.promise)
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise);
  const [original] = SEARCH_RESULTS;
  if (!original) {
    throw new Error("Missing search fixture");
  }
  const firstResult = { ...original, radio: ABANDONED_RADIO };
  const secondResult = { ...NEXT_RESULT, radio: NEXT_RADIO };
  const view = render(
    <SearchResults error={null} onLoad={onLoad} results={[firstResult]} />,
    { wrapper: QueryProvider }
  );
  fireEvent.click(view.getByRole("button"));
  view.rerender(
    <SearchResults error={null} onLoad={onLoad} results={[secondResult]} />
  );
  fireEvent.click(view.getByRole("button"));
  expect(onLoad).toHaveBeenCalledTimes(2);
  await act(async () => {
    first.resolve();
    await first.promise;
  });
  expect((view.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  await act(async () => {
    second.resolve();
    await second.promise;
  });
  expect((view.getByRole("button") as HTMLButtonElement).disabled).toBe(false);
});

test("only what opens says what it is", () => {
  const show = { ...NEXT_RESULT, artist: "NTS", type: "show" as const };
  const view = render(
    <SearchResults
      error={null}
      onLoad={handleLoad}
      onOpen={() => undefined}
      results={[
        { ...show, id: "recording", platform: "mixcloud" },
        { ...show, id: "list", isList: true, platform: "radio-shows" },
      ]}
    />,
    { wrapper: QueryProvider }
  );
  expect(
    [...view.container.querySelectorAll("button")].map(
      (row) => row.querySelectorAll("p")[1]?.textContent
    )
  ).toEqual(["NTS", "NTS · show"]);
});
