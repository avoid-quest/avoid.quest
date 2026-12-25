import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";

import { AudioManager } from "@/lib/audio";
import type { Radio } from "@/lib/audio";
import type { MeterLevel } from "@/lib/audio/manager/meter-service";
import { getFoundSongs } from "@/lib/collections/found-songs";
import { flushPlaybackSessionWrites } from "@/lib/collections/node-session-persistence";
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
import { SILENCE_MS, undoSong } from "@/lib/stores/song-deck-store";
import {
  closeSongQuestion,
  SONG_TROUBLE_MS,
} from "@/lib/stores/song-question-store";

import { installAnimationTestEnvironment } from "../shared/animation-test-utils";

const environments: ReturnType<typeof installAnimationTestEnvironment>[] = [];
const importing = installAnimationTestEnvironment();
const { DeckMenu } = await import("./deck-header");
const { DeckNextLine } = await import("./deck-next-line");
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
/** What a deck has after a load: a sound that waits. */
const put = (deckId: string, radio: Radio | null) => {
  resetPlaybackChannelRuntime(deckId);
  setPlaybackChannelRuntime(deckId, () => ({
    soundId: radio && String(radio.id),
  }));
  updatePlaybackChannel("dj", deckId, (draft) => {
    draft.radio = radio;
  });
};
const now = (state: Parameters<typeof setPlaybackChannelRuntime>[1]) =>
  act(async () => {
    setPlaybackChannelRuntime("deck-b", state);
    await Bun.sleep(5);
  });
const plays = () => now(() => ({ hasEnded: false, isPlaying: true }));
const pauses = () => now(() => ({ isPlaying: false }));
const endsRinging = () => now(() => ({ hasEnded: true, isPlaying: false }));
/** Who listens to what is still heard of Deck B, and what they do once it was silent for a second. */
const ears = new Set<(level: MeterLevel) => void>();
const waits = new Map<number, () => void>();
const rings = (level: number) =>
  act(async () => {
    for (const hear of ears) {
      hear({ leftPeak: 0, leftRms: 0, rightPeak: level, rightRms: level });
    }
    await Bun.sleep(5);
  });
const isSilent = () =>
  act(async () => {
    for (const [id, goOn] of waits) {
      waits.delete(id);
      goOn();
    }
    await Bun.sleep(5);
  });
const ends = async () => {
  await endsRinging();
  await isSilent();
};
const FILE = {
  displayName: "mine",
  duration: 1,
  fileName: "mine.mp3",
  fileSize: 1,
  itemType: "track",
  mimeType: "audio/mpeg",
  objectUrl: "blob:mine",
  platform: "local-file",
  url: "",
};
const MICROPHONE = {
  deviceId: "1",
  deviceLabel: "Mic",
  itemType: "track",
  platform: "device-input",
  url: "",
};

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
  flushPlaybackSessionWrites();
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
  setPlaybackChannelRuntime("deck-a", () => ({ isPlaying: true }));
  put("deck-b", null);
  loads.length = 0;
  looked.length = 0;
  isDeckBroken = false;
  answer = Promise.withResolvers();
  title = SONG.title;
  ears.clear();
  waits.clear();
  const { clearTimeout: forget, setTimeout: later } = globalThis;
  let timers = 0;
  spies.push(
    spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      ms?: number
    ) => {
      if (ms !== SILENCE_MS) {
        return later(run, ms);
      }
      timers -= 1;
      waits.set(timers, run);
      return timers;
    }) as typeof setTimeout),
    spyOn(globalThis, "clearTimeout").mockImplementation((id) => {
      if (!waits.delete(Number(id))) {
        Reflect.apply(forget, globalThis, [id]);
      }
    }),
    spyOn(AudioManager.getInstance(), "subscribeMeter").mockImplementation(
      (soundId, hear) => {
        if (soundId === radioOn("deck-b")?.id) {
          ears.add(hear);
        }
        return () => ears.delete(hear);
      }
    ),
    spyOn(recognizer, "identifySound").mockImplementation(async () => ({
      ...SONG,
      title,
    })),
    spyOn(versions, "loadBestVersion").mockImplementation((song, signal) => {
      looked.push(song.title);
      const mine = answer;
      const stop = () => {
        looked.push("stopped");
        mine.reject(signal.reason);
      };
      signal.addEventListener("abort", stop);
      const settled = () => signal.removeEventListener("abort", stop);
      mine.promise.then(settled, settled);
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
  put("deck-b", null);
  await undoSong("deck-b");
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
    <div aria-label="Deck A" role="group" tabIndex={-1}>
      <DeckSongLine deckId="deck-a" radio={radio} />
    </div>
    <SongAnnouncement />
    <Arriving />
    <div aria-label="Deck B" role="group" tabIndex={-1}>
      <DeckNextLine deckId="deck-b" />
    </div>
  </>
);
const press = (view: View, name: string) =>
  act(async () => {
    const button = view.getByRole("button", { name });
    button.focus();
    fireEvent.click(button);
    await Bun.sleep(5);
  });
/** Presses what Deck B shows. */
const pressOnB = (view: View, name: string) =>
  act(async () => {
    const button = within(
      view.getByRole("group", { name: "Deck B" })
    ).getByRole("button", { name });
    button.focus();
    fireEvent.click(button);
    await Bun.sleep(5);
  });
const hasKeyboard = () =>
  document.activeElement?.getAttribute("aria-label") ??
  document.activeElement?.textContent;
/** A line as a listener reads it, buttons in brackets, a lit one with a star. */
const readsIn = (shown: Element | null) =>
  [
    ...[...(shown?.querySelectorAll("p, p > span:last-child") ?? [])]
      .map(({ textContent }) => textContent)
      .filter((_, index) => index !== 1),
    ...[...(shown?.querySelectorAll("button:not([aria-haspopup])") ?? [])].map(
      (button) =>
        `[${button.textContent || button.getAttribute("aria-label")}${button.getAttribute("aria-pressed") === "true" ? "*" : ""}]`
    ),
  ].join(" ");
const lineOn = (view: View, name: string) =>
  readsIn(
    view.getByRole("group", { name }).querySelector('[data-slot="song-line"]')
  );
/** The answer on Deck A. */
const reads = (view: View) => lineOn(view, "Deck A");
/** What Deck B says is next, or what it had before. */
const readsB = (view: View) => lineOn(view, "Deck B");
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
  expect(reads(view)).toBe("Xtal Looking for it… [Deck B*] [Close]");
  expect(readsB(view)).toBe("");
  expect(loads).toEqual([]);
  await settle(track("xtal"));
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B*] [Close]");
  expect(readsB(view)).toBe("before Previous [Undo]");
  expect(says(view)).toBe("Xtal waits on Deck B");
  // The button that was pressed is still there, and has the keyboard.
  expect(document.activeElement?.textContent).toBe("Deck B");
  await act(async () => {
    fireEvent.click(document.activeElement as HTMLElement);
    await Bun.sleep(5);
  });
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  expect(readsB(view)).toBe("");
  expect(says(view)).toBe("Deck B is as it was");
  expect(loads).toEqual(["deck-b xtal", "deck-b before"]);
  // It was found once, and once is enough.
  await press(view, "Load it on Deck B");
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B*] [Close]");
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
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B*] [Close]");
  expect(looked).toEqual(["Xtal"]);
});

test("nobody looks any more once the answer is closed, unless the song was sent", async () => {
  put("deck-b", track("busy"));
  await plays();
  const view = await ask();
  await press(view, "Close");
  expect(looked).toEqual(["Xtal", "stopped"]);
  answer = Promise.withResolvers();
  await askAgain(view);
  await press(view, "Load it on Deck B");
  await press(view, "Close");
  expect(looked).toEqual(["Xtal", "stopped", "Xtal"]);
  expect(readsB(view)).toBe("Xtal Next [Take Xtal off]");
});

test("while the other deck plays the song is next there, and goes on it at its end", async () => {
  put("deck-b", track("busy"));
  await plays();
  const view = await ask();
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  await press(view, "Load it on Deck B");
  expect(reads(view)).toBe("Xtal Next [Deck B*] [Close]");
  expect(readsB(view)).toBe("Xtal Next [Take Xtal off]");
  expect(says(view)).toBe("Next on Deck B");
  // What plays there is what the deck shows.
  expect(arrives(view)?.textContent).toBe("");
  await settle(track("xtal"));
  await press(view, "Close");
  expect(readsB(view)).toBe("Xtal Next [Take Xtal off]");
  expect(loads).toEqual([]);
  await ends();
  expect(loads).toEqual(["deck-b xtal"]);
  expect(readsB(view)).toBe("busy Previous [Undo]");
  expect(says(view)).toBe("Xtal waits on Deck B");
  expect(radioOn("deck-b")).toMatchObject({
    name: "Xtal",
    platformMetadata: { artist: "Aphex Twin", name: "Xtal" },
  });
  await pressOnB(view, "Undo");
  expect(loads).toEqual(["deck-b xtal", "deck-b busy"]);
  expect(readsB(view)).toBe("");
});

test("a pause isn't the end: the deck goes on, or one press puts the song there", async () => {
  put("deck-b", track("busy"));
  await plays();
  const view = await ask();
  await press(view, "Load it on Deck B");
  await pauses();
  // It isn't found yet.
  expect(readsB(view)).toBe("Xtal Next [Take Xtal off]");
  await settle(track("xtal"));
  expect(readsB(view)).toBe("Xtal Next [Load] [Take Xtal off]");
  await now(() => ({ isLoading: true }));
  expect(readsB(view)).toBe("Xtal Next [Take Xtal off]");
  await now(() => ({ isLoading: false, isPlaying: true }));
  expect(readsB(view)).toBe("Xtal Next [Take Xtal off]");
  await pauses();
  expect(loads).toEqual([]);
  await pressOnB(view, "Load");
  expect(loads).toEqual(["deck-b xtal"]);
  expect(readsB(view)).toBe("busy Previous [Undo]");
  // The keyboard goes on from the deck, where Play is.
  expect(hasKeyboard()).toBe("Deck B");
});

test("an ejected deck takes the song, and has nothing to bring back", async () => {
  put("deck-b", track("busy"));
  await plays();
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  await act(async () => {
    put("deck-b", null);
    await Bun.sleep(5);
  });
  expect(loads).toEqual(["deck-b xtal"]);
  expect(readsB(view)).toBe("");
  await press(view, "Load it on Deck B");
  expect(loads).toEqual(["deck-b xtal", "deck-b nothing"]);
  expect(radioOn("deck-b")).toBeNull();
});

test("a deck that ends before the song is found gets it then", async () => {
  put("deck-b", track("busy"));
  await plays();
  const view = await ask();
  await press(view, "Load it on Deck B");
  await ends();
  expect(loads).toEqual([]);
  await settle(track("xtal"));
  await isSilent();
  expect(loads).toEqual(["deck-b xtal"]);
});

test("the x only takes the song off the deck", async () => {
  put("deck-b", track("busy"));
  await plays();
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  await pressOnB(view, "Take Xtal off");
  expect(readsB(view)).toBe("");
  expect(hasKeyboard()).toBe("Deck B");
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  await ends();
  expect(loads).toEqual([]);
  expect(getFoundSongs().map((song) => song.title)).toContain("Xtal");
  // What was found stays with the answer.
  await press(view, "Load it on Deck B");
  expect(loads).toEqual(["deck-b xtal"]);
  expect(looked).toEqual(["Xtal"]);
});

test("the newest song is the next one", async () => {
  put("deck-b", track("busy"));
  await plays();
  const view = await ask();
  await press(view, "Load it on Deck B");
  title = "Ageispolis";
  answer = Promise.withResolvers();
  await askAgain(view);
  expect(reads(view)).toBe("Ageispolis Kept in Found songs [Deck B] [Close]");
  expect(readsB(view)).toBe("Xtal Next [Take Xtal off]");
  await press(view, "Load it on Deck B");
  expect(looked).toEqual(["Xtal", "Ageispolis", "stopped"]);
  await settle(track("ageispolis"));
  expect(readsB(view)).toBe("Ageispolis Next [Take Ageispolis off]");
  await ends();
  expect(loads).toEqual(["deck-b ageispolis"]);
});

test("a second press frees the other deck at once, however long the search takes to end", async () => {
  spies.push(
    spyOn(versions, "loadBestVersion").mockReturnValue(new Promise(() => {}))
  );
  const view = await ask();
  await press(view, "Load it on Deck B");
  expect(arrives(view)?.textContent).toBe("Xtal Aphex Twin");
  await press(view, "Load it on Deck B");
  expect(arrives(view)?.textContent).toBe("");
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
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

test("a deck that starts to play while the song is looked for keeps what it plays", async () => {
  put("deck-b", track("before"));
  const view = await ask();
  await press(view, "Load it on Deck B");
  await plays();
  expect(arrives(view)?.textContent).toBe("");
  expect(readsB(view)).toBe("Xtal Next [Take Xtal off]");
  await settle(track("xtal"));
  // It waits for the end now, like any other.
  await pauses();
  expect(loads).toEqual([]);
  expect(readsB(view)).toBe("Xtal Next [Load] [Take Xtal off]");
});

test("a deck that gets something else while the song is looked for keeps it", async () => {
  for (const before of [null, track("before")]) {
    answer = Promise.withResolvers();
    put("deck-b", before);
    // biome-ignore lint/performance/noAwaitInLoops: one deck after the other
    const view = await ask();
    await press(view, "Load it on Deck B");
    act(() => put("deck-b", track("my pick")));
    expect(arrives(view)?.textContent).toBe("");
    await settle(track("xtal"));
    expect(loads).toEqual([]);
    expect(readsB(view)).toBe("Xtal Next [Load] [Take Xtal off]");
    await pressOnB(view, "Take Xtal off");
    view.unmount();
  }
});

test("nothing takes the place of a file or a microphone by itself, for want of an Undo", async () => {
  for (const platformMetadata of [FILE, MICROPHONE]) {
    loads.length = 0;
    answer = Promise.withResolvers();
    put("deck-b", { ...track("mine"), platformMetadata } as unknown as Radio);
    // biome-ignore lint/performance/noAwaitInLoops: one deck after the other
    const view = await ask();
    await press(view, "Load it on Deck B");
    expect(arrives(view)?.textContent).toBe("");
    await settle(track("xtal"));
    await ends();
    expect(loads).toEqual([]);
    expect(readsB(view)).toBe("Xtal Next [Load] [Take Xtal off]");
    await pressOnB(view, "Load");
    expect(loads).toEqual(["deck-b xtal"]);
    expect(readsB(view)).toBe("");
    view.unmount();
  }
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
  expect(reads(view)).toBe("Xtal Looking for it… [Deck B*] [Close]");
  await settle(track("xtal"));
  expect(loads).toEqual(["deck-b xtal"]);
});

test("once the song plays there, there is nothing to undo, also after a pause", async () => {
  put("deck-b", track("before"));
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  await plays();
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
  await pauses();
  expect(readsB(view)).toBe("");
  expect(loads).toEqual(["deck-b xtal"]);
});

test("closing the answer or another station doesn't undo what was sent", async () => {
  const view = await ask();
  await press(view, "Load it on Deck B");
  view.rerender(line({ ...station, streamUrl: "https://nts.test/2" }));
  expect(reads(view)).toBe("");
  await settle(track("xtal"));
  expect(loads).toEqual(["deck-b xtal"]);
});

test("nothing comes to a deck that nobody looks at, and the song is next there", async () => {
  put("deck-b", track("before"));
  const view = await ask();
  await press(view, "Load it on Deck B");
  view.unmount();
  // Another mode: the deck keeps its source, without a sound.
  resetPlaybackChannelRuntime("deck-b");
  await settle(track("xtal"));
  expect(loads).toEqual([]);
  const back = render(line());
  await act(() => Bun.sleep(5));
  await now(() => ({ soundId: "before" }));
  expect(loads).toEqual([]);
  expect(readsB(back)).toBe("Xtal Next [Load] [Take Xtal off]");
});

test("says on both decks when it can't, and for a moment only", async () => {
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
    const trouble = "Xtal Not found here. It's in Found songs.";
    expect(reads(view)).toBe(`${trouble} [Deck B] [Close]`);
    expect(readsB(view)).toBe(`${trouble} [Take Xtal off]`);
    expect(document.activeElement?.textContent).toBe("Deck B");
    act(() => passTime());
    expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
    expect(readsB(view)).toBe("");

    answer = Promise.withResolvers();
    await press(view, "Load it on Deck B");
    // The first trouble is over and takes nothing away.
    act(() => passTime());
    expect(reads(view)).toBe("Xtal Looking for it… [Deck B*] [Close]");
    await act(async () => {
      answer.reject(new Error("No platform answered"));
      await Bun.sleep(5);
    });
    expect(reads(view)).toContain("Couldn't look for it. Try again in a bit.");
  } finally {
    globalThis.setTimeout = later;
  }
});

test("a deck that can't load the song says so itself", async () => {
  isDeckBroken = true;
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  expect(loads).toEqual(["deck-b xtal"]);
  expect(readsB(view)).toBe("");
  expect(reads(view)).toBe("Xtal Kept in Found songs [Deck B] [Close]");
});

test("what somebody picks on the deck stays, also when the song is found first", async () => {
  put("deck-b", track("before"));
  const view = render(
    <>
      <DeckMenu deckId="deck-a" onReset={async () => {}} radio={station} />
      <div aria-label="Deck A" role="group" tabIndex={-1}>
        <DeckSongLine deckId="deck-a" radio={station} />
      </div>
    </>
  );
  await askAgain(view);
  await press(view, "Load it on Deck B");
  // Deck B shows its list of sources, without the line.
  await settle(track("xtal"));
  expect(loads).toEqual(["deck-b xtal"]);
  act(() => put("deck-b", track("my pick")));
  view.rerender(line());
  await act(() => Bun.sleep(5));
  expect(loads).toEqual(["deck-b xtal"]);
  expect(readsB(view)).toBe("");
});

test("the keyboard goes on from the deck when its line changes by itself", async () => {
  put("deck-b", track("busy"));
  await plays();
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  view.getByRole("button", { name: "Take Xtal off" }).focus();
  await ends();
  expect(readsB(view)).toBe("busy Previous [Undo]");
  expect(hasKeyboard()).toBe("Deck B");
});

test("a file that made room doesn't come back broken", async () => {
  put("deck-b", {
    ...track("mine"),
    platformMetadata: FILE,
  } as unknown as Radio);
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  await pressOnB(view, "Load");
  await press(view, "Load it on Deck B");
  expect(loads).toEqual(["deck-b xtal", "deck-b nothing"]);
});

test("an echo rings out before the song takes its place", async () => {
  put("deck-b", track("busy"));
  await plays();
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  await endsRinging();
  const first = [...waits.keys()];
  await rings(0.5);
  // Between two of its beats.
  await rings(0);
  await rings(0.01);
  // Each one starts the wait again.
  expect(waits.size).toBe(1);
  expect([...waits.keys()]).not.toEqual(first);
  expect(loads).toEqual([]);
  expect(readsB(view)).toBe("Xtal Next [Load] [Take Xtal off]");
  await rings(0);
  await isSilent();
  expect(loads).toEqual(["deck-b xtal"]);
  expect(ears.size).toBe(0);
});

test("a station picked while an echo rings stays on the deck", async () => {
  put("deck-b", track("busy"));
  await plays();
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  await endsRinging();
  await rings(0.5);
  await act(async () => {
    put("deck-b", track("picked"));
    await Bun.sleep(5);
  });
  await isSilent();
  expect(loads).toEqual([]);
  expect(readsB(view)).toBe("Xtal Next [Load] [Take Xtal off]");
});

test("sent again after it played, the song starts over and has no Undo of itself", async () => {
  const view = await ask();
  await press(view, "Load it on Deck B");
  await settle(track("xtal"));
  await plays();
  await pauses();
  await press(view, "Load it on Deck B");
  expect(loads).toEqual(["deck-b xtal", "deck-b xtal"]);
  expect(readsB(view)).toBe("");
});
