import { useEffect } from "react";

import { getAudioSettings } from "@/lib/collections";
import { getDjDeckModule } from "@/lib/dj-deck";

const SHORTCUT_INTERACTION_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="combobox"]';

export function useDjKeyboard() {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the Q and W keys, from anywhere on the page
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const { target } = e;
      if (
        e.defaultPrevented ||
        !(target instanceof Element) ||
        target.closest(SHORTCUT_INTERACTION_SELECTOR)
      ) {
        return;
      }

      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      if (!getAudioSettings().cueOutputId) {
        return;
      }

      switch (e.key.toLowerCase()) {
        case "q": {
          e.preventDefault();
          getDjDeckModule().deck("deck-a").change({ type: "cue" });
          break;
        }
        case "w": {
          e.preventDefault();
          getDjDeckModule().deck("deck-b").change({ type: "cue" });
          break;
        }
        default: {
          break;
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);
}
