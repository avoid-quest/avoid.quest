import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
  mock,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";

import type { Radio } from "@/lib/audio";
import { foundSongsCollection } from "@/lib/collections/found-songs";
import {
  DECK_A_CHANNEL_ID,
  DECK_B_CHANNEL_ID,
  getPlaybackChannel,
  initializePlaybackSessions,
  updatePlaybackChannel,
} from "@/lib/collections/playback-sessions";
import {
  addSessionRadio,
  removeSessionRadio,
} from "@/lib/collections/session-radios";
import { getDjDeckModule } from "@/lib/dj-deck";
import { PLATFORM_ITEMS } from "@/lib/dj-library-sources";
import * as finder from "@/lib/found-songs/find-versions";
import { getMidiControl } from "@/lib/midi";
import type { BandcampMetadata } from "@/lib/platform-types";
import { pretendDecks } from "@/lib/player/fake-decks";
import { arrivingRadio, showArrivalOn } from "@/lib/stores/deck-arrival-store";
import { setDjError } from "@/lib/stores/dj-runtime-store";
import {
  resetPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";
import { undoSong } from "@/lib/stores/song-deck-store";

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

Object.defineProperty(dom.window, "matchMedia", {
  configurable: true,
  value: (query: string) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    matches: false,
    media: query,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  }),
});

const previousGlobals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  CustomEvent: dom.window.CustomEvent,
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  DocumentFragment: dom.window.DocumentFragment,
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  fetch: () => Promise.reject(new Error("offline")),
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  IntersectionObserver: ObserverStub,
  IS_REACT_ACT_ENVIRONMENT: true,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  ResizeObserver: ObserverStub,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  window: dom.window,
})) {
  previousGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
}

afterAll(async () => {
  // Let React finish queued passive work before restoring the browser globals.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  for (const [key, descriptor] of previousGlobals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
  getMidiControl().cleanup();
  dom.window.close();
});

// Input change detection must initialize after the DOM is available.
const { act, cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");

const SESSION_STATION: Radio = {
  id: "rb_deck-search-session-regression",
  name: "Session-only deck regression station",
  streamUrl: "https://radio.test/session-only-deck.mp3",
};

const STATION: Radio = {
  id: "station-a",
  name: "Station A",
  streamUrl: "https://radio.test/a.mp3",
};

let DeckPanel: (typeof import("./deck-panel"))["DeckPanel"];
let realUseSessionRadios: (typeof import("@/lib/hooks/use-session-radios"))["useSessionRadios"];
let restoreSessionHook: () => void = () => undefined;

beforeAll(async () => {
  // The Node-management suite replaces the session hook globally. Keep the
  // real collection-backed hook available without adding another module mock.
  ({ useSessionRadios: realUseSessionRadios } = (await import(
    `../../../../lib/hooks/use-session-radios.ts?${"deck-real-sessions"}`
  )) as typeof import("@/lib/hooks/use-session-radios"));
  // The mobile console test replaces this module with mock.module, which
  // leaks across files in one `bun test` process. The query suffix loads a
  // real instance.
  ({ DeckPanel } = (await import(
    `./deck-panel.tsx?${"unmocked"}`
  )) as typeof import("./deck-panel"));
});

function setDeckRadio(channelId: string, radio: Radio | null) {
  updatePlaybackChannel("dj", channelId, (draft) => {
    draft.radio = radio;
  });
}

let soundsLanded = 0;

/**
 * Puts `radio` on deck A as a load that commits does: the deck's old sound
 * goes and a new one plays the source.
 */
function landSource(radio: Radio) {
  resetPlaybackChannelRuntime(DECK_A_CHANNEL_ID);
  setDeckRadio(DECK_A_CHANNEL_ID, radio);
  soundsLanded += 1;
  setPlaybackChannelRuntime(DECK_A_CHANNEL_ID, () => ({
    soundId: `left_${radio.id}:${soundsLanded}`,
  }));
}

/** A device or shared-tab source as deck A's device load builds it. */
function deviceSource(
  device: { deviceId: string; deviceLabel: string } & (
    | { capture: "display"; sourceUrl: string }
    | { capture?: undefined }
  )
): Radio {
  return {
    enabled: true,
    id: "device-input-left",
    name: device.deviceLabel,
    platformMetadata: {
      ...device,
      channelCount: 2,
      channelSelection: { left: 0, right: 1 },
      itemType: "track",
      platform: "device-input",
      url: "",
    },
    streamUrl: "",
  };
}

const bandcampTrack = (id: string, streamUrl: string): Radio => ({
  id,
  name: id,
  platformMetadata: { itemType: "track", platform: "bandcamp", url: "" },
  streamUrl,
});

function renderDeckA() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DeckPanel deckId="deck-a" />
    </QueryClientProvider>
  );
}

function isPickerOpen(view: ReturnType<typeof renderDeckA>) {
  return view.queryByRole("tab", { name: "Other sources" }) !== null;
}

const CHANGE_SOURCE = /change source/iu;
const CHANGE_DEVICE = /change device/iu;

function openSourcePicker(view: ReturnType<typeof renderDeckA>) {
  fireEvent.click(view.getByRole("button", { name: CHANGE_SOURCE }));
  expect(isPickerOpen(view)).toBeTrue();
}

describe("DeckPanel source picker", () => {
  // The DJ session outlives each test, so what a test writes is put back.
  let volumesBefore = new Map<string, number>();
  let decks: ReturnType<typeof pretendDecks>;

  beforeEach(async () => {
    const sessionHooks = await import("@/lib/hooks/use-session-radios");
    const sessionHook = spyOn(
      sessionHooks,
      "useSessionRadios"
    ).mockImplementation(realUseSessionRadios);
    restoreSessionHook = () => sessionHook.mockRestore();
    await initializePlaybackSessions();
    volumesBefore = new Map(
      [DECK_A_CHANNEL_ID, DECK_B_CHANNEL_ID].map((channelId) => [
        channelId,
        getPlaybackChannel("dj", channelId)?.volume ?? 1,
      ])
    );
    setDeckRadio(DECK_A_CHANNEL_ID, STATION);
    decks = pretendDecks();
  });

  afterEach(() => {
    cleanup();
    getMidiControl().cleanup();
    restoreSessionHook();
    resetPlaybackChannelRuntime(DECK_A_CHANNEL_ID);
    setDeckRadio(DECK_A_CHANNEL_ID, null);
    decks.stop();
    removeSessionRadio(SESSION_STATION.id as string);
    for (const [channelId, volume] of volumesBefore) {
      updatePlaybackChannel("dj", channelId, (draft) => {
        draft.volume = volume;
      });
    }
  });

  test("stays open while either deck's channel settings change", () => {
    const view = renderDeckA();
    openSourcePicker(view);

    act(() => {
      updatePlaybackChannel("dj", DECK_B_CHANNEL_ID, (draft) => {
        draft.volume = 0.3;
      });
      updatePlaybackChannel("dj", DECK_A_CHANNEL_ID, (draft) => {
        draft.volume = 0.5;
      });
    });

    expect(isPickerOpen(view)).toBeTrue();
  });

  test("the list of sources ends above Cancel, and doesn't lie on it", () => {
    const view = renderDeckA();
    openSourcePicker(view);
    // The search only gives its rows the room there is inside a column.
    const search = view
      .getByRole("searchbox")
      .closest(".flex-1.overflow-hidden");
    expect(search?.parentElement?.className.split(" ")).toEqual(
      expect.arrayContaining(["flex", "flex-col", "min-h-0"])
    );
  });

  test("what is on its way stands in front, and what it came from is still there", () => {
    const view = renderDeckA();
    openSourcePicker(view);
    const stop = mock(() => undefined);
    let end = () => {};
    act(() => {
      end = showArrivalOn("deck-a")(
        arrivingRadio({ artist: "Aphex Twin", title: "Xtal" }),
        stop
      );
    });
    const picker = view.getByText("Stations").closest(".hidden");
    expect(picker).not.toBeNull();
    expect(view.getByTitle("Xtal · Aphex Twin")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Eject" }));
    expect(stop).toHaveBeenCalledTimes(1);
    act(() => end());
    expect(view.queryByTitle("Xtal · Aphex Twin")).toBeNull();
    expect(isPickerOpen(view)).toBeTrue();
    expect(view.getByText("Stations").closest(".hidden")).toBeNull();
  });

  test("the focus stays on a deck while something arrives, and is never taken from elsewhere", () => {
    const view = renderDeckA();
    openSourcePicker(view);
    const arrive = () => {
      let end = () => {};
      act(() => {
        end = showArrivalOn("deck-a")(
          arrivingRadio({ title: "Xtal" }),
          () => undefined
        );
      });
      return () => act(() => end());
    };
    const deck = view.getByRole("group", { name: "Deck A" });
    act(() => view.getByRole("searchbox").focus());
    const end = arrive();
    expect(document.activeElement).toBe(deck);
    act(() => view.getByRole("button", { name: "Eject" }).focus());
    end();
    expect(document.activeElement).toBe(deck);
    // Somebody went on elsewhere.
    act(() => deck.blur());
    arrive()();
    expect(document.activeElement).toBe(document.body);
  });

  test("what a deck got in the meantime is what it shows", () => {
    const view = renderDeckA();
    let end = () => {};
    act(() => {
      end = showArrivalOn("deck-a")(
        arrivingRadio({ title: "Xtal" }),
        () => undefined
      );
    });
    expect(view.queryByTitle("Xtal")).not.toBeNull();
    act(() => setDeckRadio(DECK_A_CHANNEL_ID, { ...STATION, id: "other" }));
    expect(view.queryByTitle("Xtal")).toBeNull();
    act(() => end());
  });

  test("a track that arrives keeps the cover its row had", () => {
    const cover = (size: number) =>
      `https://i1.sndcdn.com/a-t${size}x${size}.jpg`;
    const shown = () => view.container.querySelector("img")?.src;
    const view = renderDeckA();
    let end = () => {};
    act(() => {
      end = showArrivalOn("deck-a")(
        arrivingRadio({ artwork: cover(200), title: "Xtal" }),
        () => undefined
      );
    });
    expect(shown()).toBe(cover(200));
    const radio = arrivingRadio({ artwork: cover(500), title: "Xtal" });
    const platformMetadata: BandcampMetadata = {
      artwork: cover(500),
      itemType: "track",
      name: "Xtal",
      platform: "bandcamp",
      thumbnail: cover(200),
      url: "https://aphextwin.bandcamp.com/track/xtal",
    };
    act(() => {
      setDeckRadio(DECK_A_CHANNEL_ID, {
        ...radio,
        id: "xtal",
        platformMetadata,
      });
      end();
    });
    expect(shown()).toBe(cover(200));
  });

  test("a deck says itself what went wrong, once, and the other one doesn't", () => {
    const words = "Couldn't reach it. Press Play again.";
    const view = renderDeckA();
    act(() => setDjError(words, "deck-b"));
    expect(view.queryByText(words)).toBeNull();
    act(() => setDjError(words, "deck-a"));
    // Beside its own Play, and in no box of its own.
    expect(view.getByText(words).closest('[role="alert"]')).toBeNull();
    // Without anything on it, above its sources.
    act(() => setDeckRadio(DECK_A_CHANNEL_ID, null));
    expect(view.getByText(words).closest('[role="alert"]')).not.toBeNull();
    act(() => {
      setDjError(null, "deck-a");
      setDjError(null, "deck-b");
    });
    expect(view.queryByText(words)).toBeNull();
  });

  test("what went wrong is gone once one leaves it, or picks something else", () => {
    const words = "Microphone blocked. Allow it in your browser settings.";
    setDeckRadio(DECK_A_CHANNEL_ID, null);
    const view = renderDeckA();
    act(() => setDjError(words, "deck-a"));
    expect(view.queryByText(words)).not.toBeNull();
    act(() => getDjDeckModule().pendingSource.cancel("deck-a"));
    expect(view.queryByText(words)).toBeNull();

    act(() => setDjError(words, "deck-a"));
    let end = () => {};
    act(() => {
      end = showArrivalOn("deck-a")(
        arrivingRadio({ title: "Xtal" }),
        () => undefined
      );
    });
    act(() => end());
    expect(view.queryByText(words)).toBeNull();
  });

  test("a deck that plays keeps its seek bar when something else fails", () => {
    const words = "YouTube doesn't give it out right now.";
    setDeckRadio(DECK_A_CHANNEL_ID, {
      ...STATION,
      platformMetadata: {
        duration: 294,
        itemType: "track",
        name: "Xtal",
        platform: "bandcamp",
        url: "",
      },
    });
    const play = (isPlaying: boolean) =>
      setPlaybackChannelRuntime(DECK_A_CHANNEL_ID, () => ({ isPlaying }));
    play(true);
    const view = renderDeckA();
    act(() => setDjError(words, "deck-a"));
    const isBarHidden = () =>
      view.getByLabelText("Seek position").closest(".invisible") !== null;
    expect(isBarHidden()).toBeFalse();
    expect(view.getAllByText(words)).toHaveLength(1);
    // It is about the deck's own track once that doesn't play.
    act(() => play(false));
    expect(isBarHidden()).toBeTrue();
    expect(view.getAllByText(words)).toHaveLength(1);
    act(() => setDjError(null, "deck-a"));
  });

  test("beside Effects stands why nobody hears them, unless something worse does", () => {
    const words = "Effects are off: this device is too slow.";
    const view = renderDeckA();
    act(() => setDjError(words, "deck-a:effects"));
    const [note] = view.getAllByRole("alert");
    expect(note?.textContent).toBe(words);
    expect(view.getAllByText(words)).toHaveLength(1);
    // It lies beside the title and takes no room, so nothing moves.
    expect(note?.closest(".absolute")).not.toBeNull();
    act(() => setDjError("Couldn't reach it.", "deck-a"));
    expect(view.queryByText(words)).toBeNull();
    act(() => setDjError(null, "deck-a"));
    expect(view.getAllByText(words)).toHaveLength(1);
    act(() => setDjError(null, "deck-a:effects"));
    expect(view.queryByRole("alert")).toBeNull();
  });

  test("on a small screen, a section that opens below the edge comes into sight, and nothing else moves it", () => {
    const { matchMedia } = dom.window;
    const media = spyOn(dom.window, "matchMedia");
    const shown: Element[] = [];
    dom.window.Element.prototype.scrollIntoView = function scrollIntoView(
      this: Element
    ) {
      shown.push(this);
    };
    const openEffects = () => {
      const trigger = renderDeckA().getByRole("button", { name: /^Effects/u });
      if (trigger.getAttribute("aria-expanded") === "false") {
        fireEvent.click(trigger);
      }
      const section = trigger.closest('[data-slot="accordion-item"]');
      const panel = section?.querySelector('[data-slot="accordion-content"]');
      if (!(section && panel?.firstElementChild)) {
        throw new Error("no Effects");
      }
      return { inside: panel.firstElementChild, panel, section };
    };
    // Without `AnimationEvent`, as in jsdom, React waits for WebKit's old name.
    const end = (element: Element) =>
      fireEvent(
        element,
        new dom.window.Event("webkitAnimationEnd", { bubbles: true })
      );
    end(openEffects().panel);
    expect(shown).toEqual([]);
    cleanup();
    media.mockImplementation((query: string) => ({
      ...matchMedia(query),
      matches: true,
    }));
    const { inside, panel, section } = openEffects();
    end(panel);
    expect(shown).toEqual([section]);
    end(inside);
    expect(shown).toHaveLength(1);
    media.mockRestore();
    Reflect.deleteProperty(dom.window.Element.prototype, "scrollIntoView");
  });

  test("a click on a repeated song loads it at its place in the list", () => {
    const song = (title: string) => ({
      streamUrl: `https://radio.test/${title}.mp3`,
      title,
    });
    setDeckRadio(DECK_A_CHANNEL_ID, {
      id: "repeats",
      name: "Repeats",
      platformMetadata: {
        displayName: "Repeats",
        duration: 0,
        fileName: "repeats.m3u",
        fileSize: 0,
        isLocal: false,
        itemType: "playlist",
        mimeType: "audio/x-mpegurl",
        platform: "static-audio",
        streamUrl: song("A").streamUrl,
        tracks: ["A", "B", "A"].map(song),
        url: "https://radio.test/repeats.m3u",
      },
      streamUrl: song("A").streamUrl,
    });
    const load = spyOn(
      getDjDeckModule().deck("deck-a"),
      "load"
    ).mockResolvedValue({ type: "loaded" });
    try {
      const view = renderDeckA();
      fireEvent.click(view.getByRole("button", { name: "Tracks (1/3)" }));
      fireEvent.click(view.getByRole("button", { name: /^3\s*A$/u }));
      expect(load).toHaveBeenCalledWith(
        expect.objectContaining({
          radio: expect.objectContaining({
            platformMetadata: expect.objectContaining({ currentTrackIndex: 2 }),
          }),
          streamUrl: song("A").streamUrl,
        })
      );
    } finally {
      load.mockRestore();
    }
  });

  test("closes for a found song that is next, and holds one back while somebody chooses", async () => {
    landSource(STATION);
    setPlaybackChannelRuntime(DECK_A_CHANNEL_ID, () => ({ isPlaying: true }));
    // Another test file's songs can still be there.
    for (const id of foundSongsCollection.state.keys()) {
      foundSongsCollection.delete(id);
    }
    foundSongsCollection.insert({
      foundAt: 1,
      id: "xtal",
      station: "NTS",
      title: "Xtal",
    });
    const load = spyOn(getDjDeckModule().deck("deck-a"), "load");
    const find = spyOn(finder, "findVersions").mockResolvedValue([
      {
        certain: true,
        creator: { name: "Aphex Twin" },
        id: "1",
        kind: "track",
        source: "bandcamp",
        title: "Xtal",
        type: "media",
        url: "https://bandcamp.test/xtal",
      },
    ]);
    const open = spyOn(finder, "openVersion").mockResolvedValue({
      radio: { id: "x", name: "x", streamUrl: "https://track.test/x.mp3" },
      seconds: 1,
    });
    try {
      load.mockResolvedValue({ type: "loaded" });
      const view = renderDeckA();
      openSourcePicker(view);
      fireEvent.click(view.getByRole("tab", { name: "Found songs" }));
      fireEvent.click(await view.findByRole("button", { name: /^Xtal/u }));
      fireEvent.click(
        await view.findByRole("button", { name: /^Next: Xtal/u })
      );
      await waitFor(() => expect(isPickerOpen(view)).toBeFalse());
      expect(view.getByRole("button", { name: "Take Xtal off" })).toBeTruthy();

      openSourcePicker(view);
      act(() =>
        setPlaybackChannelRuntime(DECK_A_CHANNEL_ID, () => ({
          hasEnded: true,
          isPlaying: false,
        }))
      );
      expect(isPickerOpen(view)).toBeTrue();
      expect(load).not.toHaveBeenCalled();
      fireEvent.click(view.getByRole("button", { name: "Cancel" }));
      // After a second of silence.
      await waitFor(() => expect(load).toHaveBeenCalledTimes(1), {
        timeout: 4000,
      });
      await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    } finally {
      load.mockRestore();
      find.mockRestore();
      open.mockRestore();
      foundSongsCollection.delete("xtal");
      await act(() => undoSong("deck-a"));
    }
  });

  test("closes when a different source lands on the deck", () => {
    const view = renderDeckA();
    openSourcePicker(view);

    act(() => {
      setDeckRadio(DECK_A_CHANNEL_ID, {
        id: "station-b",
        name: "Station B",
        streamUrl: "https://radio.test/b.mp3",
      });
    });

    expect(isPickerOpen(view)).toBeFalse();
  });

  test("a form to change the source stays for its next track, and closes for another source", () => {
    const isFormOpen = () =>
      view.queryByRole("button", { name: CHANGE_SOURCE }) === null;
    landSource(bandcampTrack("album", "https://track.test/1"));
    const view = renderDeckA();
    fireEvent.click(view.getByRole("button", { name: CHANGE_SOURCE }));
    expect(isFormOpen()).toBeTrue();

    act(() => landSource(bandcampTrack("album", "https://track.test/2")));
    expect(isFormOpen()).toBeTrue();

    act(() => landSource(bandcampTrack("single", "https://track.test/3")));
    expect(isFormOpen()).toBeFalse();
  });

  test("a link with the name of a file changes its source once it is a station", () => {
    const url = "https://radio.test/audio.mp3";
    setDeckRadio(DECK_A_CHANNEL_ID, {
      enabled: true,
      id: "link",
      name: "audio",
      platformMetadata: {
        displayName: "audio",
        duration: 0,
        fileName: "audio.mp3",
        fileSize: 0,
        isLocal: false,
        itemType: "track",
        mimeType: "audio/mpeg",
        platform: "static-audio",
        streamUrl: url,
        url,
      },
      streamUrl: url,
    });
    const view = renderDeckA();
    expect(view.queryByRole("button", { name: "Change file" })).not.toBeNull();
    act(() => {
      setPlaybackChannelRuntime(DECK_A_CHANNEL_ID, () => ({ isStation: true }));
    });
    expect(view.queryByRole("button", { name: "Change file" })).toBeNull();
    openSourcePicker(view);
  });

  test("closes when another device source lands under the deck's device id", () => {
    landSource(
      deviceSource({
        capture: "display",
        deviceId: "display",
        deviceLabel: "Shared tab",
        sourceUrl: "https://radio.test/show",
      })
    );
    const view = renderDeckA();
    fireEvent.click(view.getByRole("button", { name: CHANGE_DEVICE }));
    expect(isPickerOpen(view)).toBeTrue();

    act(() => {
      landSource(deviceSource({ deviceId: "mic", deviceLabel: "Microphone" }));
    });

    expect(isPickerOpen(view)).toBeFalse();
  });

  for (const surface of ["pending platform", "change loaded source"] as const) {
    test(`${surface} search finds a station held only in the session library`, async () => {
      addSessionRadio(SESSION_STATION);
      if (surface === "pending platform") {
        decks.open();
        const [searchSource] = PLATFORM_ITEMS;
        if (!searchSource) {
          throw new Error("Missing search source");
        }
        await getDjDeckModule()
          .deck("deck-a")
          .load({ radio: searchSource, type: "library" });
      } else {
        setDeckRadio(DECK_A_CHANNEL_ID, {
          ...STATION,
          platformMetadata: {
            itemType: "track",
            platform: "soundcloud",
            url: "https://soundcloud.com/artist/track",
          },
        });
      }
      const view = renderDeckA();
      if (surface === "change loaded source") {
        fireEvent.click(view.getByRole("button", { name: CHANGE_SOURCE }));
      }
      fireEvent.click(view.getByRole("combobox", { name: "Platform" }));
      const stationLibrary = view
        .getAllByRole("option")
        .find((option) => option.textContent?.trim() === "Station library");
      if (!stationLibrary) {
        throw new Error("Missing Station library option");
      }
      fireEvent.pointerDown(stationLibrary);
      fireEvent.click(stationLibrary);
      const input = view.getByRole("searchbox", {
        name: "Search or paste a link",
      });
      fireEvent.change(input, { target: { value: SESSION_STATION.name } });
      const form = input.closest("form");
      if (!form) {
        throw new Error("Missing search form");
      }
      fireEvent.submit(form);
      await waitFor(() =>
        expect(view.queryByText(SESSION_STATION.name) !== null).toBe(true)
      );
    });
  }
});
