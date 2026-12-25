import { loadSentry } from "@avoid.quest/error/client";

/**
 * What loads when. The rule:
 *
 * - What the page shows and plays with, it imports, and names in its first lines: see
 *   `opening-files.ts` beside `vite.config.ts`, which stops a build where that grows.
 * - What it needs only afterwards is here. It comes by itself once the app is there, so that it
 *   works without a network, too, and at once for whoever needs it sooner.
 * - What somebody opens, such as Settings, loads at the touch, beside what opens it.
 *
 * A failed load is not kept: the next one asks again. And `import()` stands outside of components, as
 * React's compiler skips one that has it, which then draws all of its parts anew at every change.
 */

/** Finds the songs of YouTube, SoundCloud and the others, and the addresses they play from. */
export const loadPlatforms = () => import("./dj-platform-stream-port");

const AFTERWARDS = [loadSentry, loadPlatforms];

/** When the page has nothing to do, or after a moment where the browser can't tell (Safari). */
const whenIdle = () =>
  new Promise<void>((resolve) => {
    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(() => resolve(), { timeout: 5000 });
    } else {
      setTimeout(resolve, 500);
    }
  });

/** One after another, so that a station that starts meanwhile has the line. */
export async function loadTheRest(
  parts: readonly (() => Promise<unknown>)[] = AFTERWARDS
): Promise<void> {
  for (const load of parts) {
    await whenIdle();
    await load().catch(() => undefined);
  }
}
