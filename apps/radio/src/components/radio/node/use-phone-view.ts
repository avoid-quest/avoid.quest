import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import type { FlowViewport } from "./flow-adapter";
import { useNodesInitialized, useReactFlow } from "./flow-adapter";
import { PHONE_NODE_WIDTH, phoneView } from "./phone-layout";
import type { PhoneLayout } from "./phone-layout";

type Size = { height: number; width: number };

/**
 * What a phone shows of the patch. It opens on all of it, or on its top where
 * all would be too small for a finger, and follows it until a finger moves the
 * canvas. It isn't saved: the patch's own view belongs to a wider screen.
 */
export function usePhoneView({
  layout,
  reveal,
  savedView,
  wrapperRef,
}: {
  /** null on anything but a phone. */
  layout: PhoneLayout | null;
  /** A node just added. */
  reveal: { nodeId: string } | null;
  savedView: FlowViewport;
  wrapperRef: RefObject<HTMLElement | null>;
}) {
  const { getViewport, setViewport } = useReactFlow();
  const isReady = useNodesInitialized();
  const [frame, setFrame] = useState<Size | null>(null);
  const [view, setView] = useState<"away" | "home" | "whole">("home");
  const hasOpened = useRef(false);
  const isPhone = layout !== null;

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!(wrapper && isPhone)) {
      return;
    }
    let { width: lastWidth } = wrapper.getBoundingClientRect();
    const observer = new ResizeObserver(() => {
      const { height, width } = wrapper.getBoundingClientRect();
      setFrame({ height, width });
      // Turned: the patch stands differently.
      if (width !== lastWidth) {
        lastWidth = width;
        setView("home");
      }
    });
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [isPhone, wrapperRef]);

  // Nothing here saves a view, so a new one is another patch, e.g. an import.
  const { x: savedX, y: savedY, zoom: savedZoom } = savedView;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new view is the signal
  useEffect(() => setView("home"), [savedX, savedY, savedZoom]);

  const home = layout && frame ? phoneView(layout.box, frame) : null;
  const whole = layout && frame ? phoneView(layout.box, frame, true) : null;
  const shown = { away: null, home, whole }[view];
  const { x = 0, y = 0, zoom = 0 } = shown ?? {};
  useLayoutEffect(() => {
    if (isReady && zoom > 0) {
      setViewport({ x, y, zoom }, { duration: hasOpened.current ? 200 : 0 });
      hasOpened.current = true;
    }
  }, [isReady, setViewport, x, y, zoom]);

  const isAllAtHome = home?.zoom === whole?.zoom;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each node added
  useEffect(() => {
    const place = reveal && layout?.positions.get(reveal.nodeId);
    if (!(place && frame) || (isAllAtHome && view === "home")) {
      return;
    }
    const now = view === "away" || !shown ? getViewport() : shown;
    const left = now.x + place.x * now.zoom;
    const top = now.y + place.y * now.zoom;
    const isBeside =
      left < 0 || left + PHONE_NODE_WIDTH * now.zoom > frame.width;
    if (!isBeside && top > 0 && top + 60 * now.zoom < frame.height) {
      return;
    }
    setView("away");
    setViewport(
      {
        x: isBeside
          ? (frame.width - PHONE_NODE_WIDTH * now.zoom) / 2 - place.x * now.zoom
          : now.x,
        y: frame.height / 2 - (place.y + 26) * now.zoom,
        zoom: now.zoom,
      },
      { duration: 250 }
    );
  }, [reveal]);

  return {
    setView,
    /** Set while there is more to see: it shows all of the patch, or goes back. */
    showAll:
      view === "away" || !isAllAtHome
        ? () => setView(isAllAtHome || view === "whole" ? "home" : "whole")
        : null,
  };
}
