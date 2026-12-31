import { loadSentry } from "@avoid.quest/error/client";

import { getBrowserStorage } from "@/lib/browser-storage";
import { MIDI_STORAGE_KEY } from "@/lib/midi/storage-key";

/**
 * What loads when. The rule:
 *
 * - What the page shows and plays with, it imports, and names in its first lines: see
 *   `opening-files.ts` beside `vite.config.ts`, which stops a build where that grows.
 * - What it needs only afterwards is here. It comes by itself once the app is there, so that it
 *   works without a network, too, and at once for whoever needs it sooner.
 * - What only some need, such as a controller, loads for those who have one.
 * - What somebody opens, such as Settings, loads at the touch, beside what opens it.
 *
 * A failed load is not kept: the next one asks again. And `import()` stands outside of components, as
 * React's compiler skips one that has it, which then draws all of its parts anew at every change.
 */

/**
 * Finds the songs of YouTube, SoundCloud and the others, and the addresses they play from. Loads as
 * soon as there is one that could play next, so that it starts at the first tap.
 */
export const loadPlatforms = () => import("./dj-platform-stream-port");

/** Lets a controller that was allowed on an earlier visit move things. */
const startMidi = async () => {
  if (!getBrowserStorage("localStorage")?.getItem(MIDI_STORAGE_KEY)) {
    return;
  }
  const { getMidiControl } = await import("./midi");
  getMidiControl().start();
};

// Safari waits before each, and has no MIDI.
const AFTERWARDS = [loadSentry, startMidi];

/** When the page has nothing to do, or after a moment where the browser can't tell (Safari). */
const whenIdle = () =>
  // oxlint-disable-next-line promise/avoid-new -- the browser tells it by a call
  new Promise<void>((resolve) => {
    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(() => resolve(), { timeout: 5000 });
    } else {
      setTimeout(resolve, 500);
    }
  });

/** When the network is back, or after a while: a server that was away tells nobody. */
const whenBack = () =>
  // oxlint-disable-next-line promise/avoid-new -- the browser tells it by an event
  new Promise<void>((resolve) => {
    window.addEventListener("online", () => resolve(), { once: true });
    setTimeout(resolve, 30_000);
  });

/**
 * One after another, so that a station that starts meanwhile has the line. What fails is asked for
 * again, as nobody else would start MIDI or tell Sentry of the last error.
 */
export async function loadTheRest(
  parts: readonly (() => Promise<unknown>)[] = AFTERWARDS
): Promise<void> {
  const failed: (() => Promise<unknown>)[] = [];
  for (const load of parts) {
    // oxlint-disable-next-line no-await-in-loop -- The next one waits until the page is idle again.
    await whenIdle();
    // oxlint-disable-next-line no-await-in-loop -- One after another, as said above.
    await load().catch(() => failed.push(load));
  }
  if (failed.length > 0) {
    await whenBack();
    await loadTheRest(failed);
  }
}
