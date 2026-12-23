import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

import { act, cleanup, fireEvent, render } from "@testing-library/react";

import type { Radio } from "@/lib/audio";
import {
  createDefaultChannel,
  getPlaybackChannel,
  playbackSessionsCollection,
  updatePlaybackChannel,
} from "@/lib/collections/playback-sessions";
import * as decks from "@/lib/dj-deck";
import * as versions from "@/lib/found-songs/find-versions";
import * as recognizer from "@/lib/recognize/identify-sound";
import {
  resetPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";
import {
  closeSongQuestion,
  SONG_TROUBLE_MS,
} from "@/lib/stores/song-question-store";

import { installAnimationTestEnvironment } from "../shared/animation-test-utils";

const environments: ReturnType<typeof installAnimationTestEnvironment>[] = [];
const importing = installAnimationTestEnvironment();
const { DeckMenu } = await import("./deck-header");
const { DeckSongLine } = await import("./deck-song-line");
const { SongAnnouncement } = await import("@/components/radio/song-line");
const { useArrival } = await import("@/lib/stores/deck-arrival-store");
importing.restore();

const station: Radio = {
  id: "nts",
  name: "NTS 1",
  streamUrl: "https://nts.test/1",
};
const track = (id: string): Radio => ({
  id,
  name: id,
  platformMetadata: { itemType: "track", platform: "bandcamp", url: "" },
  streamUrl: `https://track.test/${id}`,
});
const SONG = {
  artist: "Aphex Twin",
  provider: "shazam",
  title: "Xtal",
} as const;
const radioOn = (deckId: string) =>
  getPlaybackChannel("dj", deckId)?.radio ?? null;
const put = (deckId: string, radio: Radio | null) =>
  updatePlaybackChannel("dj", deckId, (draft) => {
    draft.radio = radio;
  });

const IDLE = { isLoading: false, isPlaying: false };

/** What was asked of the decks. */
const loads: string[] = [];
/** What was looked for, and whether it was stopped. */
const looked: string[] = [];
let answer = Promise.withResolvers<Radio | null>();
let isDeckBroken = false;
let title: string = SONG.title;
const spies: { mockRestore: () => void }[] = [];

beforeEach(async () => {
  environments.push(installAnimationTestEnvironment());
  await playbackSessionsCollection.stateWhenReady();
  for (const id of playbackSessionsCollection.state.keys()) {
    playbackSessionsCollection.delete(id);
  }
  playbackSessionsCollection.insert({
    activeChannelId: null,
    channels: [
      createDefaultChannel("deck-a", "deck-a", 0),
      createDefaultChannel("deck-b", "deck-b", 1),
    ],
    crossfadePosition: 0.5,
    headphoneVolume: 1,
    id: "dj",
    masterVolume: 1,
    tempo: 120,
  });
  put("deck-a", station);
  setPlaybackChannelRuntime("deck-a", () => ({
    isPlaying: true,
    soundId: "a",
  }));
  resetPlaybackChannelRuntime("deck-b");
  loads.length = 0;
  looked.length = 0;
  isDeckBroken = false;
  answer = Promise.withResolvers();
  title = SONG.title;
  spies.push(
    spyOn(recognizer, "identifySound").mockImplementation(async () => ({
      ...SONG,
      title,
    })),
    spyOn(versions, "loadBestVersion").mockImplementation((song, signal) => {
      looked.push(song.title);
      signal.addEventListener("abort", () => looked.push("stopped"));
      const mine = answer;
      signal.addEventListener("abort", () => mine.reject(signal.reason));
      return mine.promise;
    }),
    spyOn(decks, "getDjDeckModule").mockReturnValue({
      deck: (deckId: string) => ({
        load: mock(
          async (intent: { autoPlay: boolean; radio: Radio | null }) => {
            loads.push(
              `${deckId} ${intent.radio?.id ?? "nothing"}${intent.autoPlay ? " and plays" : ""}`
            );
            if (!isDeckBroken) {
              put(deckId, intent.radio);
            }
            return { type: "loaded" };
          }
        ),
      }),
    } as unknown as ReturnType<typeof decks.getDjDeckModule>)
  );
});
afterEach(async () => {
  cleanup();
  closeSongQuestion("deck-a");
  await act(() => Bun.sleep(2));
  for (const spy of spies.splice(0)) {
    spy.mockRestore();
  }
  environments.pop()?.restore();
});

type View = ReturnType<typeof render>;
const line = (radio = station) => (
  <>
    <DeckMenu deckId="deck-a" onReset={async () => {}} radio={radio} />
    <DeckSongLine deckId="deck-a" radio={radio} />
    <SongAnnouncement />
    <Arriving />
  </>
);
const press = (view: View, name: string) =>
  act(async () => {
    const button = view.getByRole("button", { name });
    button.focus();
    fireEvent.click(button);
    await Bun.sleep(5);
  });
/** The line as a listener reads it, buttons in brackets. */
const reads = (view: View) => {
  const shown = view.container.querySelector('[data-slot="song-line"]');
  return [
    ...[...(shown?.querySelectorAll("p, p > span:last-child") ?? [])]
      .map(({ textContent }) => textContent)
      .filter((_, index) => index !== 1),
    ...[...(shown?.querySelectorAll("button:not([aria-haspopup])") ?? [])].map(
      (button) => `[${button.textContent || button.getAttribute("aria-label")}]`
    ),
  ].join(" ");
};
/** What Deck B shows of a song on its way. */
function Arriving() {
  const arriving = useArrival("deck-b");
  const metadata = arriving?.radio.platformMetadata as { artist?: string };
  return (
    <button data-slot="arriving" onClick={arriving?.stop} type="button">
      {arriving ? `${arriving.radio.name} ${metadata.artist}` : ""}
    </button>
  );
}
const arrives = (view: View) =>
  view.container.querySelector<HTMLElement>('[data-slot="arriving"]');
const says = (view: View) =>
  view.container.querySelector('[aria-live="polite"]')?.textContent;
const askAgain = async (view: View) => {
  await press(view, "Deck A options");
  await act(async () => {
    fireEvent.click(view.getByRole("menuitem", { name: "Identify song" }));
    await Bun.sleep(5);
  });
};
const ask = async () => {
  const view = render(line());
  await askAgain(view);
  return view;
};
const settle = (radio: Radio | null) =>
  act(async () => {
    answer.resolve(radio);
    await Bun.sleep(5);
  });

test("the song waits on the free deck, paused, and one press brings back what was there", async () => {
  put("deck-b", track("before"));
  const view = await ask();
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  await press(view, "Load it on Deck B");
  expect(reads(view)).toBe("Xtal Looking for it… [Stop] [Close]");
  expect(loads).toEqual([]);
  await settle(track("xtal"));
  expect(reads(view)).toBe("Xtal Waiting on Deck B [Undo] [Close]");
  expect(says(view)).toBe("Waiting on Deck B");
  expect(document.activeElement?.textContent).toBe("Undo");
  await press(view, "Undo");
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  expect(says(view)).toBe("Deck B is as it was");
  expect(loads).toEqual(["deck-b xtal", "deck-b before"]);
  // It was found once, and once is enough.
  await press(view, "Load it on Deck B");
  expect(reads(view)).toBe("Xtal Waiting on Deck B [Undo] [Close]");
  expect(looked).toEqual(["Xtal"]);
});

test("the song is looked for before anybody asks, without a word", async () => {
  const view = await ask();
  expect(looked).toEqual(["Xtal"]);
  expect(says(view)).toBe("This is Xtal by Aphex Twin. Kept in Found songs.");
  expect(arrives(view)?.textContent).toBe("");
  await settle(track("xtal"));
  expect(loads).toEqual([]);
  await press(view, "Load it on Deck B");
  expect(reads(view)).toBe("Xtal Waiting on Deck B [Undo] [Close]");
  expect(looked).toEqual(["Xtal"]);
});

test("Stop frees the other deck at once, however long the search takes to end", async () => {
  spies.push(
    spyOn(versions, "loadBestVersion").mockReturnValue(new Promise(() => {}))
  );
  const view = await ask();
  await press(view, "Load it on Deck B");
  expect(arrives(view)?.textContent).toBe("Xtal Aphex Twin");
  await press(view, "Stop");
  expect(arrives(view)?.textContent).toBe("");
});

test("nobody looks while the other deck is taken, and never twice", async () => {
  setPlaybackChannelRuntime("deck-b", () => ({ isPlaying: true }));
  const view = await ask();
  expect(looked).toEqual([]);
  const other = (isPlaying: boolean) =>
    act(() => setPlaybackChannelRuntime("deck-b", () => ({ isPlaying })));
  other(false);
  expect(looked).toEqual(["Xtal"]);
  other(true);
  expect(looked).toEqual(["Xtal", "stopped"]);
  other(false);
  expect(looked).toEqual(["Xtal", "stopped"]);
  answer = Promise.withResolvers();
  await press(view, "Load it on Deck B");
  expect(looked).toEqual(["Xtal", "stopped", "Xtal"]);
});

test("what was found stays when the other deck was taken for a while", async () => {
  const view = await ask();
  await settle(track("xtal"));
  act(() => setPlaybackChannelRuntime("deck-b", () => ({ isPlaying: true })));
  act(() => setPlaybackChannelRuntime("deck-b", () => ({ isPlaying: false })));
  await press(view, "Load it on Deck B");
  expect(loads).toEqual(["deck-b xtal"]);
  expect(looked).toEqual(["Xtal"]);
});

test("the other deck shows the song from the press on, and can stop it", async () => {
  const view = await ask();
  await press(view, "Load it on Deck B");
  expect(arrives(view)?.textContent).toBe("Xtal Aphex Twin");
  await act(async () => {
    arrives(view)?.click();
    await Bun.sleep(5);
  });
  expect(arrives(view)?.textContent).toBe("");
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  expect(looked).toEqual(["Xtal", "stopped"]);
  answer = Promise.withResolvers();
  await press(view, "Load it on Deck B");
  await settle(track("whatever its platform calls it"));
  expect(arrives(view)?.textContent).toBe("");
  // Loaded, it has the names it was announced with.
  expect(radioOn("deck-b")).toMatchObject({
    name: "Xtal",
    platformMetadata: { artist: "Aphex Twin", name: "Xtal" },
  });
});

test("the other deck shows its own as soon as it has or plays something else", async () => {
  const view = await ask();
  await press(view, "Load it on Deck B");
  expect(arrives(view)?.textContent).toBe("Xtal Aphex Twin");
  act(() => put("deck-b", track("my pick")));
  expect(arrives(view)?.textContent).toBe("");
  await settle(track("xtal"));
  answer = Promise.withResolvers();
  await askAgain(view);
  await press(view, "Load it on Deck B");
  expect(arrives(view)?.textContent).toBe("Xtal Aphex Twin");
  act(() => setPlaybackChannelRuntime("deck-b", () => ({ isLoading: true })));
  expect(arrives(view)?.textContent).toBe("");
});

test("a look ahead that failed isn't what the press gets", async () => {
  const view = await ask();
  await act(async () => {
    answer.reject(new Error("No platform answered"));
    await Bun.sleep(5);
  });
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  answer = Promise.withResolvers();
  await press(view, "Load it on Deck B");
  expect(reads(view)).toBe("Xtal Looking for it… [Stop] [Close]");
  await settle(track("xtal"));
  expect(loads).toEqual(["deck-b xtal"]);
});

test("an empty deck is empty again after Undo", async () => {
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  await press(view, "Undo");
  expect(loads).toEqual(["deck-b xtal", "deck-b nothing"]);
  expect(radioOn("deck-b")).toBeNull();
});

test("a deck that plays or loads is never offered, nor one whose sound wouldn't come back", async () => {
  put("deck-b", track("busy"));
  const view = await ask();
  const states = [{ isPlaying: true }, { isLoading: true, isPlaying: false }];
  for (const state of states) {
    act(() => setPlaybackChannelRuntime("deck-b", () => state));
    expect(reads(view)).toBe("Xtal Kept in Found songs [Close]");
  }
  act(() => setPlaybackChannelRuntime("deck-b", () => ({ isLoading: false })));
  expect(reads(view)).toContain("[Deck B]");
  act(() =>
    put("deck-b", {
      ...track("mine"),
      platformMetadata: {
        displayName: "mine",
        duration: 1,
        fileName: "mine.mp3",
        fileSize: 1,
        itemType: "track",
        mimeType: "audio/mpeg",
        objectUrl: "blob:mine",
        platform: "local-file",
        url: "",
      },
    } as unknown as Radio)
  );
  expect(reads(view)).toBe("Xtal Kept in Found songs [Close]");
  act(() =>
    put("deck-b", {
      ...track("mic"),
      platformMetadata: {
        deviceId: "1",
        deviceLabel: "Mic",
        itemType: "track",
        platform: "device-input",
        url: "",
      },
    } as unknown as Radio)
  );
  expect(reads(view)).toBe("Xtal Kept in Found songs [Close]");
});

test("a deck that starts to play while it looks stays as it is", async () => {
  put("deck-b", track("before"));
  const view = render(line());
  for (const state of [{ isPlaying: true }, { isLoading: true }]) {
    act(() => setPlaybackChannelRuntime("deck-b", () => IDLE));
    answer = Promise.withResolvers();
    // biome-ignore lint/performance/noAwaitInLoops: one press after the other
    await askAgain(view);
    await press(view, "Load it on Deck B");
    act(() => setPlaybackChannelRuntime("deck-b", () => state));
    await settle(track("xtal"));
    expect(reads(view)).toBe(
      "Xtal Deck B is in use now. It's in Found songs. [Close]"
    );
  }
  expect(loads).toEqual([]);
});

test("a deck that gets something else while it looks keeps it", async () => {
  const view = await ask();
  await press(view, "Load it on Deck B");
  act(() => put("deck-b", track("my pick")));
  await settle(track("xtal"));
  expect(reads(view)).toContain("Deck B is in use now.");
  expect(loads).toEqual([]);
});

test("once the song plays there, there is nothing to undo", async () => {
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  act(() => setPlaybackChannelRuntime("deck-b", () => ({ isPlaying: true })));
  expect(reads(view)).toBe("Xtal Kept in Found songs [Close]");
  act(() => {
    setPlaybackChannelRuntime("deck-b", () => ({ isPlaying: false }));
    put("deck-b", track("next"));
  });
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  expect(loads).toEqual(["deck-b xtal"]);
});

test("the next song has its own way to the deck", async () => {
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  await press(view, "Close");
  title = "Ageispolis";
  await askAgain(view);
  expect(reads(view)).toBe("Ageispolis Kept in Found songs [Deck B] [Close]");
});

test("nothing comes to a deck that nobody looks at", async () => {
  const view = await ask();
  await press(view, "Load it on Deck B");
  view.unmount();
  await settle(track("xtal"));
  expect(loads).toEqual([]);
});

test("Stop, closing the answer and another station end the search", async () => {
  const view = await ask();
  await press(view, "Load it on Deck B");
  await press(view, "Stop");
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  answer = Promise.withResolvers();
  await press(view, "Load it on Deck B");
  await press(view, "Close");
  await settle(track("xtal"));
  expect(reads(view)).toBe("");
  answer = Promise.withResolvers();
  await askAgain(view);
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  await press(view, "Load it on Deck B");
  view.rerender(line({ ...station, streamUrl: "https://nts.test/2" }));
  await settle(track("xtal"));
  expect(loads).toEqual([]);
});

test("says in the same place when it can't, and for a moment only", async () => {
  const { setTimeout: later } = globalThis;
  let passTime = () => {};
  globalThis.setTimeout = ((run: () => void, ms?: number) => {
    if (ms === SONG_TROUBLE_MS) {
      passTime = run;
      return 0;
    }
    return later(run, ms);
  }) as typeof setTimeout;
  try {
    const view = await ask();
    await press(view, "Load it on Deck B");
    await settle(null);
    expect(reads(view)).toBe(
      "Xtal Not found here. It's in Found songs. [Deck B] [Close]"
    );
    expect(document.activeElement?.textContent).toBe("Deck B");
    act(() => passTime());
    expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");

    answer = Promise.withResolvers();
    await press(view, "Load it on Deck B");
    // The first trouble is over and takes nothing away.
    act(() => passTime());
    expect(reads(view)).toBe("Xtal Looking for it… [Stop] [Close]");
    await act(async () => {
      answer.reject(new Error("No platform answered"));
      await Bun.sleep(5);
    });
    expect(reads(view)).toContain("Couldn't look for it. Try again in a bit.");

    answer = Promise.withResolvers();
    isDeckBroken = true;
    await press(view, "Load it on Deck B");
    await settle(track("xtal"));
    expect(reads(view)).toContain("Couldn't load it. It's in Found songs.");
    expect(looked).toEqual(["Xtal", "stopped", "Xtal", "Xtal"]);
  } finally {
    globalThis.setTimeout = later;
  }
});
