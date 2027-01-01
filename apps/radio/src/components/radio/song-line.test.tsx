import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "bun:test";

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";

import type { Radio } from "@/lib/audio";
import type { PlatformMetadata } from "@/lib/platform-types";
import { pretendPlays } from "@/lib/player/fake-player";
import { empty, present, recordOf, standIn } from "@/lib/test-values";

import { installAnimationTestEnvironment } from "./dj/shared/animation-test-utils";

let SongLine: (typeof import("./song-line"))["SongLine"];
let RadioItemActions: (typeof import("./radio-item-actions"))["RadioItemActions"];
let SongAnnouncement: (typeof import("./song-line"))["SongAnnouncement"];

/** 5.5 seconds of MP3 frames, or a station that sends one second and waits with the others. */
const frame = new Uint8Array(417).fill(0x55);
frame.set([0xff, 0xfb, 0x90, 0x00]);
const seconds = (length: number) =>
  Buffer.concat(
    Array.from({ length: Math.ceil((length * 44_100) / 1152) }, () => frame)
  );

const asked: string[] = [];
let answer: { body?: unknown; status?: number } = {};
let others = Promise.withResolvers<void>();
const server = Bun.serve({
  fetch: async (request) => {
    const { pathname, search } = new URL(request.url);
    asked.push(`${request.method} ${pathname}${decodeURIComponent(search)}`);
    if (pathname === "/api/recognize") {
      const { sampleMs, uri } = recordOf(await request.text());
      expect(sampleMs).toBeGreaterThan(5000);
      expect(uri).toStartWith("data:audio/vnd.shazam.sig;base64,");
      return Response.json(answer.body ?? {}, { status: answer.status ?? 200 });
    }
    if (pathname === "/slow") {
      return new Response(
        new ReadableStream({
          pull: async (controller) => {
            await others.promise;
            controller.enqueue(seconds(4.5));
            controller.close();
          },
          start: (controller) => controller.enqueue(seconds(1)),
        })
      );
    }
    return pathname === "/shut"
      ? new Response("no", { status: 403 })
      : new Response(seconds(5.5));
  },
  port: 0,
});
const origin = server.url.origin;

/** jsdom has no Web Audio. What it decodes is as long as its frames, and never silent. */
class FakeOfflineAudioContext {
  decodeAudioData(buffer: ArrayBuffer) {
    const length = Math.round(
      (buffer.byteLength / 417) * (1152 / 44_100) * 16_000
    );
    const samples = Float32Array.from(
      { length },
      (_, i) => Math.sin(i / 4) * Math.sin(i / 900)
    );
    return Promise.resolve({
      getChannelData: () => samples,
      length,
      numberOfChannels: 1,
      sampleRate: 16_000,
    });
  }
}

let environment: ReturnType<typeof installAnimationTestEnvironment>;
let station = "/live.mp3";
let duration = Number.POSITIVE_INFINITY;
const restore: (() => void)[] = [];
/** Ends the wait after which a short answer goes away. */
let passTime = () => {};

beforeAll(async () => {
  const importing = installAnimationTestEnvironment();
  ({ SongAnnouncement, SongLine } = await import("./song-line"));
  ({ RadioItemActions } = await import("./radio-item-actions"));
  importing.restore();
});
beforeEach(() => {
  environment = installAnimationTestEnvironment();
  // jsdom has none, and the scroll area asks for them.
  Element.prototype.getAnimations = () => [];
  // The page's own controllers are jsdom's, which a real `fetch` refuses.
  Reflect.deleteProperty(globalThis, "AbortController");
  Reflect.deleteProperty(globalThis, "AbortSignal");
  for (const [key, value] of Object.entries({
    AbortController: natives.AbortController,
    AbortSignal: natives.AbortSignal,
    location: new URL(origin),
    OfflineAudioContext: FakeOfflineAudioContext,
    setTimeout: (run: () => void, ms?: number) => {
      if (ms !== 6000) {
        return natives.setTimeout(run, ms);
      }
      passTime = run;
      return 0;
    },
  })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value,
      writable: true,
    });
    restore.push(() =>
      before
        ? Object.defineProperty(globalThis, key, before)
        : Reflect.deleteProperty(globalThis, key)
    );
  }
  const { heard, stop } = pretendPlays("sound", "single");
  Object.defineProperties(heard, {
    duration: { get: () => duration },
    position: { value: 40 },
    url: { get: () => new URL(station, origin).href },
  });
  restore.push(stop);
  asked.length = 0;
  answer = {};
  others = Promise.withResolvers();
  station = "/live.mp3";
  duration = Number.POSITIVE_INFINITY;
});
afterEach(async () => {
  cleanup();
  await act(() => Bun.sleep(5));
  for (const undo of restore.splice(0).toReversed()) {
    undo();
  }
  environment.restore();
});
afterAll(() => server.stop(true));

const natives = { AbortController, AbortSignal, setTimeout };

const SONG = {
  artist: "Band",
  artworkUrl: "https://covers.test/1.jpg",
  provider: "shazam",
  title: "Song",
  url: "https://www.shazam.com/track/1",
};
const radioOf = (name: string): Radio => ({
  name,
  streamUrl: `https://station.test/${name}`,
});

type View = ReturnType<typeof render>;
/** What plays, with its menu and the line below it. */
const line = (
  name = "One",
  soundId: string | null = "sound",
  place = "single"
) => (
  <div data-place={place}>
    <RadioItemActions radio={radioOf(name)} song={{ place, soundId }} />
    <SongLine place={place} radio={radioOf(name)} />
  </div>
);
const menu = (view: View) =>
  present(
    view.getAllByRole("button", {
      name: /^Options for/u,
    })[0]
  );
const settle = (ms = 0) => act(() => Bun.sleep(ms));
/** Opens the menu and tells what it offers for the song, if anything. */
const offer = async (view: View) => {
  menu(view).focus();
  fireEvent.click(menu(view));
  await settle();
  return (
    view.queryByRole("menuitem", { name: /song|listening/u })?.textContent ??
    null
  );
};
const choose = async (view: View, name: string) => {
  expect(await offer(view)).toBe(name);
  fireEvent.click(view.getByRole("menuitem", { name }));
  await settle();
};
const ask = (view: View) => choose(view, "Identify song");
/** What the line says, or `null` while it isn't there. */
const said = (view: View) =>
  view.container.querySelector('[data-slot="song-line"]')?.textContent ?? null;
const reads = (view: View, text: string) =>
  waitFor(() => expect(said(view)).toBe(text), { timeout: 4000 });
const gone = (view: View) => waitFor(() => expect(said(view)).toBeNull());
const FOUND = "SongBandKept in Found songs";
/** Waits until the slow station was asked this often, and nothing else was. */
const requests = (count: number) =>
  waitFor(
    () =>
      expect(asked).toEqual(Array.from({ length: count }, () => "GET /slow")),
    { timeout: 4000 }
  );

// The tests share the modules' stores, so each leaves its place empty.
afterEach(async () => {
  const { closeSongQuestion } =
    await import("@/lib/stores/song-question-store");
  closeSongQuestion("single");
  closeSongQuestion("deck-a");
  const { foundSongsCollection } =
    await import("@/lib/collections/found-songs");
  empty(foundSongsCollection);
});

test("asks from the menu, answers below what plays, and leads nowhere else", async () => {
  answer.body = { match: SONG, ok: true };
  const view = render(line());
  expect(said(view)).toBeNull();
  const seen = new Set<string | null>();
  const watcher = new MutationObserver(() => seen.add(said(view)));
  watcher.observe(view.container, {
    characterData: true,
    childList: true,
    subtree: true,
  });
  await ask(view);
  await reads(view, FOUND);
  watcher.disconnect();
  expect([...seen]).toContain("Listening…");
  expect([...seen]).toContain("Looking it up…");
  expect(asked).toEqual(["GET /live.mp3", "POST /api/recognize"]);
  expect(view.container.querySelector("img")?.src).toBe(SONG.artworkUrl);
  expect(view.container.innerHTML.toLowerCase()).not.toContain("shazam");
  expect(view.container.querySelector("a")).toBeNull();

  // Closed, it takes no room, and the keyboard is back at the menu.
  const close = view.getByRole("button", { name: "Close" });
  close.focus();
  fireEvent.click(close);
  await gone(view);
  expect(document.activeElement).toBe(menu(view));

  // The next answer is the same song, which is kept already.
  await ask(view);
  await reads(view, FOUND);
  const { getFoundSongs } = await import("@/lib/collections/found-songs");
  expect(
    getFoundSongs().map(({ foundAt: _, id: __, ...song }) => song)
  ).toEqual([
    {
      artist: "Band",
      artworkUrl: SONG.artworkUrl,
      station: "One",
      title: "Song",
    },
  ]);
});

test("the answer leads to the kept songs", async () => {
  answer.body = { match: SONG };
  const view = render(line());
  await ask(view);
  await reads(view, FOUND);
  const kept = view.getByRole("button", { name: /Kept in Found songs/u });
  fireEvent.click(kept);
  const list = await view.findByRole("group", { name: "Found songs" });
  expect(list.textContent).toContain("Band · One");
  // A second press closes them.
  fireEvent.pointerDown(kept);
  fireEvent.click(kept);
  expect(kept.getAttribute("aria-expanded")).toBe("false");
});

test("an answer stays while the station pauses, and goes with the station", async () => {
  answer.body = { match: { ...SONG, artworkUrl: undefined }, ok: true };
  const view = render(line());
  await ask(view);
  await reads(view, FOUND);
  expect(view.container.querySelector("img")).toBeNull();
  view.rerender(line("One", null));
  expect(said(view)).toBe(FOUND);
  view.rerender(line("Two"));
  await gone(view);
  // Back at the first station, its song is long over.
  view.rerender(line("One"));
  await settle(5);
  expect(said(view)).toBeNull();
});

test("the menu offers it only for what plays and doesn't say its song", async () => {
  const view = render(line("One", null));
  expect(await offer(view)).toBeNull();
  view.unmount();
  const offeredFor = async (
    platformMetadata: Partial<PlatformMetadata>,
    length: number
  ) => {
    duration = length;
    const row = render(
      <RadioItemActions
        radio={standIn<Radio>({ ...radioOf("Track"), platformMetadata })}
        song={{ place: "single", soundId: "sound" }}
      />
    );
    const offered = await offer(row);
    row.unmount();
    return offered;
  };
  for (const [metadata, length] of [
    [{ platform: "soundcloud" }, 300],
    [{ platform: "bandcamp" }, 300],
    [{ artist: "Aphex Twin - Topic", platform: "youtube" }, 294],
  ] as const) {
    expect(await offeredFor(metadata, length)).toBeNull();
  }
  for (const [metadata, length] of [
    [{ platform: "soundcloud" }, 3600],
    [{ platform: "mixcloud" }, 600],
    [{ artist: "Boiler Room", platform: "youtube" }, 294],
    [{ platform: "static-audio" }, 238],
    [{ platform: "device-input" }, Number.POSITIVE_INFINITY],
  ] as const) {
    expect(await offeredFor(metadata, length)).toBe("Identify song");
  }
});

test("says in one line why there is no answer, and goes away", async () => {
  const troubles: [typeof answer, string][] = [
    [{ body: { match: null } }, "Don't know this one. Try again in a bit."],
    [{ status: 429 }, "That's a lot of songs. Wait a minute."],
    [{ status: 502 }, "Couldn't look it up. Try again in a bit."],
  ];
  const view = render(line());
  for (const [given, text] of troubles) {
    answer = given;
    await ask(view);
    await reads(view, text);
  }
  act(() => passTime());
  await gone(view);
});

test("listens through Radio's server where the page may not", async () => {
  station = "/shut";
  answer.body = { match: SONG };
  const view = render(line());
  await ask(view);
  await reads(view, FOUND);
  // The stand-in server is the station too, and its relay plays.
  expect(asked).toEqual([
    "GET /shut",
    `GET /api/station-sound?url=${origin}/shut`,
    "POST /api/recognize",
  ]);
});

test("the menu, the line's button and another station stop it", async () => {
  station = "/slow";
  const view = render(line());
  await ask(view);
  await requests(1);
  await choose(view, "Stop listening");
  await gone(view);
  await ask(view);
  await requests(2);
  fireEvent.click(view.getByRole("button", { name: "Stop listening" }));
  await gone(view);
  await ask(view);
  await requests(3);
  view.rerender(line("Two"));
  await gone(view);
  await settle(20);
  expect(said(view)).toBeNull();
  await requests(3);
});

test("nobody asks for a song that nobody waits for", async () => {
  station = "/slow";
  answer.body = { match: SONG };
  const view = render(line());
  await ask(view);
  await requests(1);
  // A pause doesn't take the way to stop away.
  view.rerender(line("One", null));
  await choose(view, "Stop listening");
  view.rerender(line());
  await ask(view);
  await requests(2);
  view.unmount();
  const again = render(line());
  expect(said(again)).toBeNull();
  others.resolve();
  await settle(900);
  await requests(2);
  expect(said(again)).toBeNull();
});

const node = (panel: boolean) => (
  <>
    {line()}
    {panel ? line() : null}
  </>
);

test("Node goes on listening when the panel beside the canvas shows something else", async () => {
  answer.body = { match: SONG };
  const view = render(node(true));
  await ask(view);
  view.rerender(node(false));
  expect(said(view)).toBe("Listening…");
  await reads(view, FOUND);
});

test("both layouts show one answer, each deck has its own, and it is read out once", async () => {
  answer.body = { match: SONG };
  const view = render(
    <>
      {line()}
      {line()}
      {line("One", "other", "deck-a")}
      <SongAnnouncement />
    </>
  );
  const heard: (string | null | undefined)[] = [];
  const voice = view.container.querySelector('[aria-live="polite"]');
  const listener = new MutationObserver(() => heard.push(voice?.textContent));
  listener.observe(present(voice), {
    characterData: true,
    childList: true,
    subtree: true,
  });
  await ask(view);
  await waitFor(() => expect(view.getAllByText("Song")).toHaveLength(2), {
    timeout: 4000,
  });
  expect(
    view.container.querySelector(
      '[data-place="deck-a"] [data-slot="song-line"]'
    )
  ).toBeNull();
  expect(asked.filter((call) => call.startsWith("GET"))).toHaveLength(1);
  listener.disconnect();
  expect(heard).toEqual([
    "Listening",
    "This is Song by Band. Kept in Found songs.",
  ]);
});
