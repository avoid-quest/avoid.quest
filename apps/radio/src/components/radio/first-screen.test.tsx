import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";

import type { Radio } from "@/lib/audio";

import { installSettingsTestDom } from "../settings/settings-test-dom";

const dom = installSettingsTestDom();
const { act, cleanup, render, renderHook } =
  await import("@testing-library/react");
const { hydrateRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
type State = typeof import("@/lib/first-screen");

let opened = 0;
let state: State;
let FirstScreen: (typeof import("./first-screen"))["FirstScreen"];
let RadioLoadingSkeleton: (typeof import("./radio-loading-skeleton"))["RadioLoadingSkeleton"];
let useFirstScreenTakeover: (typeof import("./single/use-first-screen-takeover"))["useFirstScreenTakeover"];

// The first screen goes for good, so each test opens the page anew.
beforeEach(async () => {
  opened += 1;
  const fresh: State = await import(`../../lib/first-screen.ts?page=${opened}`);
  state = { ...fresh };
  void mock.module("@/lib/first-screen", () => state);
  ({ FirstScreen } = await import("./first-screen"));
  ({ RadioLoadingSkeleton } = await import("./radio-loading-skeleton"));
  ({ useFirstScreenTakeover } =
    await import("./single/use-first-screen-takeover"));
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});
afterAll(() => dom.window.close());

function Page({
  children,
  path = "/",
}: React.PropsWithChildren<{ path?: string }>) {
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: createRootRoute(),
  });
  return (
    <RouterContextProvider router={router}>
      <FirstScreen>{children}</FirstScreen>
    </RouterContextProvider>
  );
}

const screen = () => document.querySelector("[data-first-screen]");
const settle = () => act(() => Promise.resolve());

describe("FirstScreen", () => {
  test("keeps the rows its script changed when React takes the page over", async () => {
    const loading = (
      <Page>
        <RadioLoadingSkeleton />
      </Page>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(loading);
    document.body.replaceChildren(container);
    const page = screen();
    if (page) {
      page.innerHTML = "<button>Mine</button>";
    }
    const row = page?.firstChild;
    const onRecoverableError = mock();
    const root = await act(() =>
      hydrateRoot(container, loading, { onRecoverableError })
    );
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(screen()?.firstChild).toBe(row ?? null);
    // Drawing the page again must not empty it.
    await act(() =>
      root.render(
        <Page>
          <RadioLoadingSkeleton mode="dj" />
        </Page>
      )
    );
    expect(screen()?.firstChild).toBe(row ?? null);
    await act(() => root.unmount());
  });

  test("stays while one loading screen replaces another, then goes for good", async () => {
    const view = render(
      <Page>
        <RadioLoadingSkeleton key="a" />
      </Page>
    );
    view.rerender(
      <Page>
        <RadioLoadingSkeleton key="b" />
      </Page>
    );
    await settle();
    expect(screen()).not.toBeNull();
    view.rerender(<Page>the app</Page>);
    await settle();
    expect(screen()).toBeNull();
    view.rerender(
      <Page>
        <RadioLoadingSkeleton mode="dj" />
      </Page>
    );
    await settle();
    expect(screen()).toBeNull();
  });

  test("is only on the home page", () => {
    render(
      <Page path="/legal">
        <RadioLoadingSkeleton />
      </Page>
    );
    expect(screen()).toBeNull();
  });
});

describe("taking over from the first screen", () => {
  const stations: Radio[] = [
    { id: "1", name: "One", streamUrl: "https://radio.test/1" },
    { id: "2", name: "Two", streamUrl: "https://radio.test/2" },
  ];

  /** The first screen as the listener left it, with the app under it. */
  function takeOver(pressed: string | null) {
    document.body.innerHTML = `<div data-first-screen><input value="ja"><div data-stations><button data-station="1"></button><button data-station="${pressed}" ${pressed ? 'aria-current="true"' : ""}></button></div></div><section><div data-slot="scroll-area-viewport"></div></section>`;
    const list = document.querySelector("[data-stations]");
    if (list) {
      list.scrollTop = 120;
    }
    const steps: string[] = [];
    const selected = Promise.withResolvers<void>();
    const { result, rerender } = renderHook(() =>
      useFirstScreenTakeover({
        play: () => {
          steps.push("play");
          return Promise.resolve();
        },
        player: { current: document.querySelector("section") },
        selectRadio: ({ name }) => {
          steps.push(`select ${name}`);
          return selected.promise;
        },
        stations: [...stations],
      })
    );
    const up = renderHook(() => state.useIsFirstScreenUp());
    return { rerender, result, selected, steps, up: up.result };
  }

  test("starts the pressed station once, and stays up until it is selected", async () => {
    const { rerender, result, selected, steps, up } = takeOver("2");
    rerender();
    expect(steps).toEqual(["select Two"]);
    expect(result.current.isStartingPressed.current).toBe(true);
    await settle();
    expect(up.current).toBe(true);
    selected.resolve();
    await settle();
    expect(steps).toEqual(["select Two", "play"]);
    expect(result.current.isStartingPressed.current).toBe(false);
    expect(up.current).toBe(false);
  });

  test("knows a default station by its name, before it has an id", () => {
    expect(takeOver("Two").steps).toEqual(["select Two"]);
  });

  test("starts nothing that was not pressed, or is gone", () => {
    expect(takeOver(null).steps).toEqual([]);
    expect(takeOver("removed").steps).toEqual([]);
  });

  test("keeps the focus on the row it was on", () => {
    document.body.innerHTML = `<div data-first-screen><div data-stations><button data-station="One"></button><button data-station="Two"></button></div></div><section><button data-station="1"></button><button data-station="2"></button></section>`;
    document.querySelector<HTMLElement>('[data-station="Two"]')?.focus();
    renderHook(() =>
      useFirstScreenTakeover({
        play: () => Promise.resolve(),
        player: { current: document.querySelector("section") },
        selectRadio: () => Promise.resolve(),
        stations,
      })
    );
    expect(document.activeElement).toBe(
      document.querySelector('section [data-station="2"]')
    );
  });

  test("keeps what was typed and the scroll", () => {
    const { result } = takeOver(null);
    expect(result.current.query).toBe("ja");
    expect(result.current.isSearching).toBe(false);
    expect(
      document.querySelector('[data-slot="scroll-area-viewport"]')?.scrollTop
    ).toBe(120);
  });
});
