import { loadSentry } from "@avoid.quest/error/client";

import { getBrowserStorage } from "@/lib/browser-storage";
import { MIDI_STORAGE_KEY } from "@/lib/midi/storage-key";

export const loadPlatforms = () => import("./dj-platform-stream-port");

const startMidi = async () => {
  if (!getBrowserStorage("localStorage")?.getItem(MIDI_STORAGE_KEY)) {
    return;
  }
  const { getMidiControl } = await import("./midi");
  getMidiControl().start();
};

const AFTERWARDS = [loadSentry, startMidi];

const whenIdle = () =>
  // oxlint-disable-next-line promise/avoid-new -- the browser tells it by a call
  new Promise<void>((resolve) => {
    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(() => resolve(), { timeout: 5000 });
    } else {
      setTimeout(resolve, 500);
    }
  });

const whenBack = () =>
  // oxlint-disable-next-line promise/avoid-new -- the browser tells it by an event
  new Promise<void>((resolve) => {
    window.addEventListener("online", () => resolve(), { once: true });
    setTimeout(resolve, 30_000);
  });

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
