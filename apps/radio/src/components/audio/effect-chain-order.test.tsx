import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

// biome-ignore lint/performance/noNamespaceImport: intercept the DnD boundary while rendering the real context.
import * as dnd from "@dnd-kit/core";
import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";

import { installAnimationTestEnvironment } from "@/components/radio/dj/shared/animation-test-utils";
import { offEffect } from "@/lib/audio/effects/effects.fixture";
import { standIn } from "@/lib/test-values";

import { EffectChain } from "./effect-chain";

let clock: ReturnType<typeof installAnimationTestEnvironment>;
beforeEach(() => {
  clock = installAnimationTestEnvironment();
});
afterEach(() => {
  cleanup();
  clock.restore();
});
const ignore = () => undefined;
const gate = offEffect("Gate", "gate", 0);
const maximizer = offEffect("Maximizer", "Maximizer", 1);

function chain(effects = [gate, maximizer], onReorderEffects = ignore) {
  return (
    <EffectChain
      effects={effects}
      onAddEffect={ignore}
      onRemoveEffect={ignore}
      onReorderEffects={onReorderEffects}
      onUpdateEffect={ignore}
    />
  );
}

function order(container: HTMLElement) {
  return [...container.querySelectorAll('[aria-label^="Reorder "]')].map(
    (element) => element.getAttribute("aria-label")
  );
}

test("external reorders with the same IDs replace the displayed order", () => {
  const view = render(chain());
  const initial = order(view.container);
  view.rerender(chain([maximizer, gate]));
  expect(order(view.container)).toEqual(initial.toReversed());
});

test("an optimistic drag waits for acknowledgement, then follows external reorders", () => {
  const original = dnd.DndContext;
  let dragEnd: dnd.DndContextProps["onDragEnd"];
  const intercept = spyOn(dnd, "DndContext").mockImplementation(
    Object.assign(
      (props: dnd.DndContextProps) => {
        dragEnd = props.onDragEnd;
        return createElement(original, props);
      },
      { $$typeof: original.$$typeof }
    )
  );
  try {
    const onReorder = mock(ignore);
    const view = render(chain([gate, maximizer], onReorder));
    const initial = order(view.container);
    act(() =>
      dragEnd?.(
        standIn<dnd.DragEndEvent>({
          active: { id: "gate" },
          over: { id: "Maximizer" },
        })
      )
    );
    expect(onReorder).toHaveBeenCalledWith(["Maximizer", "gate"]);
    expect(order(view.container)).toEqual(initial.toReversed());
    view.rerender(chain([{ ...gate, enabled: false }, maximizer], onReorder));
    expect(order(view.container)).toEqual(initial.toReversed());
    view.rerender(chain([maximizer, gate], onReorder));
    view.rerender(chain([gate, maximizer], onReorder));
    expect(order(view.container)).toEqual(initial);
  } finally {
    intercept.mockRestore();
  }
});
