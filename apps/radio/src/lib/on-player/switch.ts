import { getBrowserStorage } from "@/lib/browser-storage";

const KEY = "radio-engine";

/**
 * Whether DJ mode and Single play through `createPlayer` of `@avoid.quest/media`. Off, unless
 * `?engine=kit` turned it on in this tab; `?engine=radio` turns it off again. Never for longer than the
 * tab is open, as somebody may share such a link. Read once: a page never changes its mind while it plays.
 */
let isOn: boolean | undefined;

export function isOnPlayer(): boolean {
  if (isOn === undefined) {
    const storage = getBrowserStorage("sessionStorage");
    const asked =
      typeof location === "undefined"
        ? null
        : new URLSearchParams(location.search).get("engine");
    isOn = asked === null ? storage?.getItem(KEY) === "kit" : asked === "kit";
    if (asked === "kit") {
      try {
        storage?.setItem(KEY, "kit");
      } catch {
        // It is full, so this page alone plays that way.
      }
    } else if (asked !== null) {
      storage?.removeItem(KEY);
    }
  }
  return isOn;
}
