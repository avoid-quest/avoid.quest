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
import * as sources from "@/lib/node-source-loaders";
import * as server from "@/lib/platform-client";
import * as items from "@/lib/platform-item-loader";
import type { LoadPlatformItemResult } from "@/lib/platform-item-loader";
import type { OpenedList, UnifiedSearchResult } from "@/lib/platform-types";
import { present } from "@/lib/test-values";

import {
  AllVisible,
  installAnimationTestEnvironment,
} from "../shared/animation-test-utils";

const importing = installAnimationTestEnvironment();
// Input change detection must initialize after the DOM is available.
const { act, cleanup, fireEvent, render } =
  await import("@testing-library/react");
const { ExternalSearch } = await import("./index");
importing.restore();

const SHOW = "https://radioblackout.org/shows/arsider";
const EPISODE = "radioblackout.org/podcast/arsider-maranzato";
const episode = (name: string): UnifiedSearchResult => ({
  artist: "",
  duration: 3600,
  id: `radio-shows-${name}`,
  platform: "radio-shows",
  publishedAt: "2026-10-24T10:00:00",
  title: name,
  type: "episode",
  url: `https://radioblackout.org/podcast/${name}/`,
});
const listOf = (
  names: string[],
  more: { nextCursor?: string; total?: number } = {}
): OpenedList => ({
  page: { items: names.map(episode), ...more },
  title: "ARSIDER",
  type: "show",
  url: `${SHOW}/`,
});
const RADIO: Radio = {
  id: "loaded",
  name: "Rol",
  platformMetadata: { itemType: "episode", platform: "radio-shows", url: "" },
  streamUrl: "https://stream.test/a.mp3",
};

let environment: ReturnType<typeof installAnimationTestEnvironment>;
let open: ReturnType<typeof spyOn<typeof server, "openSourceList">>;
let more: ReturnType<typeof spyOn<typeof server, "readSourceList">>;
let load: ReturnType<typeof spyOn<typeof items, "loadPlatformItem">>;
let station: ReturnType<typeof spyOn<typeof sources, "loadStreamStation">>;

beforeEach(() => {
  environment = installAnimationTestEnvironment();
  Object.assign(globalThis, { IntersectionObserver: AllVisible });
  Element.prototype.getAnimations = () => [];
  const loaded: LoadPlatformItemResult = { radio: RADIO, success: true };
  open = spyOn(server, "openSourceList").mockResolvedValue(
    listOf(["rol", "cane"])
  );
  more = spyOn(server, "readSourceList").mockResolvedValue({ items: [] });
  load = spyOn(items, "loadPlatformItem").mockResolvedValue(loaded);
  station = spyOn(sources, "loadStreamStation").mockResolvedValue({
    radio: { ...RADIO, id: "station" },
  });
  jest.useFakeTimers();
});
afterEach(async () => {
  cleanup();
  await act(() => jest.advanceTimersByTimeAsync(2));
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  for (const spy of [open, more, load, station]) {
    spy.mockRestore();
  }
  environment.restore();
});

const settle = (ms = 10) => act(() => jest.advanceTimersByTimeAsync(ms));
const paste = async (link: string) => {
  const onLoad = mock((_: Radio) => Promise.resolve());
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 1 } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <ExternalSearch onLoad={onLoad} />
    </QueryClientProvider>
  );
  const input = view.getByRole("searchbox");
  fireEvent.change(input, { target: { value: link } });
  fireEvent.submit(present(input.closest("form")));
  await settle();
  const press = async (name: RegExp | string) => {
    fireEvent.click(view.getByRole("button", { name }));
    await settle();
  };
  const rows = () =>
    [...view.container.querySelectorAll('[role="region"] button p')].map(
      (line) => line.textContent
    );
  return { onLoad, press, rows, view };
};

test("a show's link opens what is in it, with day and length, and loads nothing", async () => {
  const { onLoad, rows, view } = await paste(SHOW);
  expect(open.mock.calls[0]?.[0]).toBe(SHOW);
  expect(view.getByRole("region", { name: "ARSIDER" })).toBeTruthy();
  expect(rows()).toEqual([
    "rol",
    "24 Oct 2026 · 60:00",
    "cane",
    "24 Oct 2026 · 60:00",
  ]);
  expect(load).not.toHaveBeenCalled();
  expect(onLoad).not.toHaveBeenCalled();
});

test("one of them loads by its own page", async () => {
  const { onLoad, press } = await paste(SHOW);
  await press(/^RS cane/u);
  expect(load.mock.calls.map(([url]) => url)).toEqual([episode("cane").url]);
  expect(onLoad.mock.calls).toMatchObject([[{ id: "loaded" }]]);
});

test("Load all takes the list itself", async () => {
  const { onLoad, press } = await paste(SHOW);
  await press("Load all");
  expect(load.mock.calls.map(([url]) => url)).toEqual([SHOW]);
  expect(onLoad).toHaveBeenCalledTimes(1);
});

test("a list longer than a deck takes says how many it loads", async () => {
  open.mockResolvedValue(listOf(["rol"], { nextCursor: "2", total: 1553 }));
  const { press } = await paste(SHOW);
  await press("Load 500");
  expect(load.mock.calls.map(([url]) => url)).toEqual([SHOW]);
});

test("a list that doesn't load as a whole says so, and stays open", async () => {
  load.mockResolvedValue({ code: "X", error: "Not now.", success: false });
  const { press, rows, view } = await paste(SHOW);
  await press("Load all");
  expect(view.getByRole("alert").textContent).toBe("Not now.");
  expect(rows()).toContain("rol");
});

test("a longer list loads on at its end, and gives nothing twice", async () => {
  open.mockResolvedValue(
    listOf(["rol", "cane"], { nextCursor: "2", total: 3 })
  );
  more.mockResolvedValue({ items: [episode("cane"), episode("svarioni")] });
  const { rows, view } = await paste(SHOW);
  await settle();
  expect(more.mock.calls.map(([url, cursor]) => [url, cursor])).toEqual([
    [SHOW, "2"],
  ]);
  expect(rows().filter((line) => !line?.includes("Oct"))).toEqual([
    "rol",
    "cane",
    "svarioni",
  ]);
  expect(view.getByText("3")).toBeTruthy();
});

test("a page that fails waits for somebody to ask again", async () => {
  open.mockResolvedValue(listOf(["rol"], { nextCursor: "2" }));
  more.mockRejectedValue(new Error("Not now."));
  const { press, rows } = await paste(SHOW);
  await settle(40);
  const asked = more.mock.calls.length;
  await settle(40);
  expect(more.mock.calls.length).toBe(asked);
  more.mockResolvedValue({ items: [episode("cane")] });
  await press("Load more");
  expect(rows()).toContain("cane");
});

test("an episode's link, copied from an address bar, loads it at once", async () => {
  const { onLoad, view } = await paste(EPISODE);
  expect(open).not.toHaveBeenCalled();
  expect(load.mock.calls.map(([url]) => url)).toEqual([`https://${EPISODE}`]);
  expect(onLoad.mock.calls).toMatchObject([[{ id: "loaded" }]]);
  expect(view.queryByRole("button", { name: "Back" })).toBeNull();
});

test("a station's own page plays the station", async () => {
  const { onLoad } = await paste("https://www.nts.live/");
  expect(station.mock.calls.map(([url]) => url)).toEqual([
    "https://www.nts.live/",
  ]);
  expect(onLoad.mock.calls).toMatchObject([[{ id: "station" }]]);
});

test("a list in a list opens, and Back goes to where it was", async () => {
  const album: UnifiedSearchResult = {
    artist: "C418",
    id: "bandcamp-a1",
    isList: true,
    platform: "bandcamp",
    title: "Volume Alpha",
    type: "album",
    url: "https://c418.bandcamp.com/album/volume-alpha",
  };
  open.mockImplementation((url) =>
    Promise.resolve(
      url === album.url
        ? { ...listOf(["key"]), title: "Volume Alpha" }
        : {
            page: { items: [album] },
            title: "avoid's collection",
            type: "collection",
            url,
          }
    )
  );
  const { press, rows, view } = await paste("https://bandcamp.com/avoid");
  expect(rows()).toEqual(["Volume Alpha", "C418 · album"]);
  await press(/^BC Volume Alpha/u);
  expect(load).not.toHaveBeenCalled();
  expect(view.getByRole("region", { name: "Volume Alpha" })).toBeTruthy();
  await press("Back");
  expect(rows()).toEqual(["Volume Alpha", "C418 · album"]);
  await press("Back");
  expect(view.queryByRole("region")).toBeNull();
});

test("a list that can't be opened says why", async () => {
  open.mockRejectedValue(new Error("There's nothing at that link."));
  const { view } = await paste(SHOW);
  await settle(40);
  expect(view.getByRole("alert").textContent).toBe(
    "There's nothing at that link."
  );
});
