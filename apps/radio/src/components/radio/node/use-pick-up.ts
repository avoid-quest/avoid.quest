import { useRef } from "react";
import type { TouchEvent } from "react";

type Point = { x: number; y: number };
type Hold = {
  from: Point;
  hasMoved: boolean;
  isUp: boolean;
  node: HTMLElement;
  timer: ReturnType<typeof setTimeout>;
};

const HOLD_MS = 300;
const SLIP_PX = 8;
/** A finger drags these themselves. */
const DRAGGED = ".react-flow__handle, .nodrag";

function fingerOf(event: TouchEvent): Point {
  const finger = event.changedTouches[0];
  return { x: finger?.clientX ?? 0, y: finger?.clientY ?? 0 };
}

/**
 * On a phone a finger that moves pans the patch, also over a node. One that
 * rests on a node picks it up and moves it. React Flow has no such delay; it
 * would take the node at once. `by` is how far the finger went on the glass.
 */
export function usePickUp({
  isOn,
  onCancel,
  onDrop,
  onMove,
}: {
  isOn: boolean;
  onCancel: (nodeId: string) => void;
  onDrop: (nodeId: string, by: Point) => void;
  onMove: (nodeId: string, by: Point, event: TouchEvent) => void;
}) {
  const holdRef = useRef<Hold | null>(null);
  const letGo = () => {
    const hold = holdRef.current;
    holdRef.current = null;
    clearTimeout(hold?.timer);
    hold?.node.removeAttribute("data-picked-up");
    return hold;
  };
  const cancel = () => {
    const hold = letGo();
    if (hold?.isUp) {
      onCancel(hold.node.dataset.id ?? "");
    }
  };
  return {
    cancel,
    end: (event: TouchEvent) => {
      const hold = letGo();
      if (!hold?.isUp) {
        return;
      }
      // No click on what the finger rested on.
      event.preventDefault();
      if (hold.hasMoved) {
        const finger = fingerOf(event);
        onDrop(hold.node.dataset.id ?? "", {
          x: finger.x - hold.from.x,
          y: finger.y - hold.from.y,
        });
      }
    },
    move: (event: TouchEvent) => {
      const hold = holdRef.current;
      if (!hold) {
        return;
      }
      const finger = fingerOf(event);
      const by = { x: finger.x - hold.from.x, y: finger.y - hold.from.y };
      if (hold.isUp) {
        // The canvas stays where it is.
        event.stopPropagation();
        hold.hasMoved = true;
        onMove(hold.node.dataset.id ?? "", by, event);
      } else if (Math.hypot(by.x, by.y) > SLIP_PX) {
        letGo();
      }
    },
    start: (event: TouchEvent) => {
      cancel();
      const target = event.target instanceof Element ? event.target : null;
      const node = target?.closest<HTMLElement>(".react-flow__node");
      if (
        !(isOn && node) ||
        event.touches.length > 1 ||
        target?.closest(DRAGGED)
      ) {
        return;
      }
      const hold: Hold = {
        from: fingerOf(event),
        hasMoved: false,
        isUp: false,
        node,
        timer: setTimeout(() => {
          hold.isUp = true;
          node.setAttribute("data-picked-up", "");
        }, HOLD_MS),
      };
      holdRef.current = hold;
    },
  };
}
