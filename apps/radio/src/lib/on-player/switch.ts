import { isWebKitBrowser } from "@/lib/audio/playback/browser-support";
import { getBrowserStorage } from "@/lib/browser-storage";

const KEY = "radio-engine";

/**
 * Whether all sound goes through `createPlayer` of `@avoid.quest/media`. It does in Safari and on iPhones,
 * where only it can put effects on a live station. `?engine=kit` or `?engine=radio` chooses for this tab,
 * never for longer, as somebody may share such a link. Read once: a page never changes its mind while it plays.
 */
let isOn: boolean | undefined;

export function isOnPlayer(): boolean {
  if (isOn === undefined) {
    const storage = getBrowserStorage("sessionStorage");
    const asked =
      typeof location === "undefined"
        ? null
        : new URLSearchParams(location.search).get("engine");
    if (asked !== null) {
      try {
        storage?.setItem(KEY, asked);
      } catch {
        // It is full, so this page alone plays that way.
      }
    }
    const engine = asked ?? storage?.getItem(KEY);
    isOn = engine === "kit" || (engine !== "radio" && isWebKitBrowser());
  }
  return isOn;
}
