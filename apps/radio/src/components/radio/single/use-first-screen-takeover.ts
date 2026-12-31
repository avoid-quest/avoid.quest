import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import type { Radio } from "@/lib/audio";
import { holdFirstScreen, readFirstScreen } from "@/lib/first-screen";

/** Goes on where the first screen left off: search, scroll, focus and press. */
export function useFirstScreenTakeover({
  play,
  player,
  selectRadio,
  stations,
}: {
  play: () => Promise<void>;
  player: RefObject<HTMLElement | null>;
  selectRadio: (radio: Radio) => Promise<void>;
  stations: Radio[];
}) {
  // oxlint-disable-next-line react/hook-use-state -- It's made once and never set.
  const [{ isSearching, query }] = useState(readFirstScreen);
  const hasTakenOver = useRef(false);
  const isStartingPressed = useRef(false);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the first screen, which React didn't draw: its scroll, focus and press go on in this one
  useLayoutEffect(() => {
    if (hasTakenOver.current) {
      return;
    }
    hasTakenOver.current = true;
    const { focused, pressed, scrollTop } = readFirstScreen();
    const viewport = player.current?.querySelector(
      '[data-slot="scroll-area-viewport"]'
    );
    if (viewport) {
      viewport.scrollTop = scrollTop;
    }
    const find = (key: string | null) =>
      stations.find(({ id }) => String(id) === key) ??
      stations.find(({ name }) => name === key);
    const inFocus = find(focused);
    const rows =
      player.current?.querySelectorAll<HTMLElement>("[data-station]");
    [...(rows ?? [])]
      .find((row) => inFocus && row.dataset.station === String(inFocus.id))
      ?.focus({ preventScroll: true });
    const station = find(pressed);
    if (!station) {
      return;
    }
    isStartingPressed.current = true;
    // The first screen stays until the station is selected, so no other row
    // lights up. Selected before it plays, it stays if the browser refuses.
    const release = holdFirstScreen();
    void selectRadio(station).then(() => {
      isStartingPressed.current = false;
      release();
      return play();
    });
  }, [play, player, selectRadio, stations]);

  return { isSearching, isStartingPressed, query };
}
