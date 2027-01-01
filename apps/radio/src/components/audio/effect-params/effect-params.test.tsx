import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  test,
} from "bun:test";

import {
  describeEffect,
  MAX_EFFECT_TREE_DEPTH,
} from "@avoid.quest/media/opendaw";
import type { ContainerEffectConfig } from "@avoid.quest/media/opendaw";
import { JSDOM } from "jsdom";
import { useState } from "react";

import type { EffectConfig } from "@/lib/audio";
/** biome-ignore-all lint/performance/noJsxPropsBind: test harnesses pass inline handlers */
import { offEffect } from "@/lib/audio/effects/effects.fixture";
import { partOf, present } from "@/lib/test-values";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://radio.test",
});

class ObserverStub {
  disconnect() {
    // JSDOM does not perform layout.
  }

  observe() {
    // JSDOM does not perform layout.
  }

  unobserve() {
    // JSDOM does not perform layout.
  }
}

for (const [key, value] of Object.entries({
  CustomEvent: dom.window.CustomEvent,
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  DocumentFragment: dom.window.DocumentFragment,
  document: dom.window.document,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  NodeFilter: dom.window.NodeFilter,
  navigator: dom.window.navigator,
  ResizeObserver: ObserverStub,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  SVGElement: dom.window.SVGElement,
  window: dom.window,
})) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
}

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  configurable: true,
  value: true,
  writable: true,
});

// React DOM checks for input events when it loads, so it loads after the DOM.
const { act, cleanup, fireEvent, render } =
  await import("@testing-library/react");

// Radix Select measures and scrolls, and knobs capture the pointer, which
// JSDOM does not do.
for (const [key, value] of Object.entries({
  hasPointerCapture: (): boolean => false,
  releasePointerCapture: (): void => undefined,
  scrollIntoView: (): void => undefined,
  setPointerCapture: (): void => undefined,
})) {
  Object.defineProperty(dom.window.HTMLElement.prototype, key, {
    configurable: true,
    value,
    writable: true,
  });
}

let EffectParams: (typeof import("./container-params"))["EffectParams"];
let ParamSlider: (typeof import("./param-slider"))["ParamSlider"];
let effectConfigSchema: (typeof import("@/lib/audio/effects/effect-config-schema"))["effectConfigSchema"];
let nodeEffectConfigSchema: (typeof import("@/lib/audio/effects/effect-config-schema"))["nodeEffectConfigSchema"];

beforeAll(async () => {
  ({ EffectParams } = await import("./container-params"));
  ({ ParamSlider } = await import("./param-slider"));
  ({ effectConfigSchema, nodeEffectConfigSchema } =
    await import("@/lib/audio/effects/effect-config-schema"));
});

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

const noop = () => undefined;

/** Every MIDI learn target the rendered params expose. */
function midiTargets(
  effect: EffectConfig,
  props: Partial<Parameters<typeof EffectParams>[0]> = {}
): string[] {
  const view = render(
    <EffectParams effect={effect} onUpdate={noop} {...props} />
  );
  const targets = [...view.container.querySelectorAll("[data-midi-target]")]
    .map((element) => element.getAttribute("data-midi-target") ?? "")
    .toSorted((a, b) => a.localeCompare(b));
  cleanup();
  return targets;
}

describe("EffectParams MIDI targets", () => {
  test("a midiTargetPrefix addresses each param as <prefix>:<paramKey>", () => {
    const compressor = offEffect("Compressor", "c1", 0);
    const targets = midiTargets(compressor, { midiTargetPrefix: "node:abc" });

    expect(targets).toContain("node:abc:threshold");
    expect(targets).toContain("node:abc:ratio");
    // The shared mix row follows the same prefix.
    expect(targets).toContain("node:abc:dryWet");
    expect(targets.every((target) => target.startsWith("node:abc:"))).toBe(
      true
    );
  });

  test("the EQ and the Werkstatt take the prefix too", () => {
    const eq = midiTargets(offEffect("Revamp", "eq", 0), {
      midiTargetPrefix: "node:eq",
    });
    expect(eq.length).toBeGreaterThan(0);
    expect(eq.every((target) => target.startsWith("node:eq:"))).toBe(true);

    const werkstatt = midiTargets(offEffect("Werkstatt", "w", 0), {
      midiTargetPrefix: "node:w",
    });
    expect(werkstatt).toContain("node:w:dryWet");
  });

  test("a container's branches are node:<nodeId>:chain:<chainId>:…", () => {
    const split = offEffect("AudioEffectComposite", "split", 0);
    const chainIds = split.chains.map((chain) => chain.id);
    const targets = midiTargets(split, { midiTargetPrefix: "node:split" });

    expect(chainIds.length).toBeGreaterThan(0);
    for (const chainId of chainIds) {
      expect(targets).toContain(`node:split:chain:${chainId}:gain`);
      expect(targets).toContain(`node:split:chain:${chainId}:pan`);
    }
  });

  test("DJ callers without the prop keep their deck targets", () => {
    const compressor = offEffect("Compressor", "fx1", 0);
    const deck = midiTargets(compressor, {
      deckId: "deck-a",
      effectId: "fx1",
    });

    expect(deck).toContain("deck-a:effect:fx1:threshold");
    expect(deck).toContain("deck-a:effect:fx1:dryWet");
    expect(
      deck.every((target) => target.startsWith("deck-a:effect:fx1:"))
    ).toBe(true);

    const split = offEffect("AudioEffectComposite", "split", 0);
    const [chain] = split.chains;
    expect(
      midiTargets(split, { deckId: "deck-b", effectId: "split" })
    ).toContain(`deck-b:effect:split:chain:${chain?.id}:gain`);

    // Without a deck or a prefix, nothing is learnable.
    expect(midiTargets(compressor)).toEqual([]);
  });
});

test("a band writes its values without a space, as its column has room for seven characters", () => {
  const effect: EffectConfig = {
    ...offEffect("Revamp", "eq", 0),
    "highShelf.gain": -24,
  };
  const { container } = render(
    <EffectParams effect={effect} onUpdate={() => undefined} />
  );
  const written = [...container.querySelectorAll('[role="slider"]')].map(
    (knob) => knob.getAttribute("aria-valuetext") ?? ""
  );
  expect(written).toContain("10000Hz");
  expect(written).toContain("-24.0dB");
  // Around the bands there is room.
  expect(written).toContain("0.0 dB");
});

test("shows a knob for what a saved effect lacks, where openDAW starts it", () => {
  // As every Crusher saved before Radio had openDAW's own Mix.
  const { mix: _, ...saved } = offEffect("Crusher", "fx");
  const view = render(<EffectParams effect={saved} onUpdate={noop} />);
  const [mix] = view.getAllByRole("slider", { name: "Mix" });
  expect(mix?.getAttribute("aria-valuenow")).toBe("1");
  expect(view.getAllByRole("slider", { name: "Mix" })).toHaveLength(2);
});

describe("EffectParams selects", () => {
  test.each([
    ["Vocoder", "Band Count", "12", { bandCount: 12 }],
    ["Fold", "Over Sampling", "4x", { overSampling: 1 }],
  ] as const)(
    "a numeric %s select commits a number the schemas accept",
    async (type, label, option, expected) => {
      const onUpdate = mock((_config: Partial<EffectConfig>) => undefined);
      const effect = offEffect(type, "fx", 0);
      const view = render(<EffectParams effect={effect} onUpdate={onUpdate} />);

      fireEvent.click(view.getByRole("combobox", { name: label }));
      await act(() => jest.advanceTimersByTimeAsync(20));
      const item = view.getByRole("option", { name: option });
      fireEvent.pointerDown(item);
      fireEvent.click(item);

      expect(onUpdate).toHaveBeenCalledWith(expected);
      const updated = { ...effect, ...expected };
      expect(effectConfigSchema.safeParse(updated).success).toBe(true);
      expect(nodeEffectConfigSchema.safeParse(updated).success).toBe(true);
    }
  );

  test("a Vocoder's key is its modulator, until another is picked", async () => {
    const onUpdate = mock((_config: Partial<EffectConfig>) => undefined);
    const effect = {
      ...offEffect("Vocoder", "fx", 0),
      sidechain: { channelId: "deck-b" },
    };
    const view = render(
      <EffectParams deckId="deck-a" effect={effect} onUpdate={onUpdate} />
    );
    const modulator = view.getByRole("combobox", { name: "Modulator Source" });
    expect(modulator.textContent).toContain("External");

    fireEvent.click(modulator);
    await act(() => jest.advanceTimersByTimeAsync(20));
    const item = view.getByRole("option", { name: "Noise White" });
    fireEvent.pointerDown(item);
    fireEvent.click(item);
    expect(onUpdate).toHaveBeenCalledWith({
      modulatorSource: "noise-white",
      sidechain: undefined,
    });
  });
});

type Composite = ContainerEffectConfig;
const isComposite = (value: unknown): value is Composite =>
  Array.isArray(partOf(value, "chains"));

function composite(id: string, effects: EffectConfig[]): Composite {
  const effect: Composite = offEffect("AudioEffectComposite", id, 0);
  return {
    ...effect,
    chains: effect.chains.map((chain, index) => ({
      ...chain,
      effects: index === 0 ? effects : [],
    })),
  };
}

function StatefulEditor({
  initial,
  onUpdate = noop,
  ...props
}: Partial<Parameters<typeof EffectParams>[0]> & {
  initial: EffectConfig;
}) {
  const [effect, setEffect] = useState(initial);
  return (
    <EffectParams
      {...props}
      effect={effect}
      onUpdate={(patch) => {
        onUpdate(patch);
        setEffect((current) => {
          const next = { ...current };
          return Object.assign(next, patch);
        });
      }}
    />
  );
}

describe("shared root and nested controls", () => {
  test.each([false, true])(
    "rows, EQ bands and special editors (nested: %s)",
    async (nested) => {
      const cases = [
        ["Compressor", "Compressor", "Envelope"],
        ["Gate", "Gate", "Envelope"],
        ["Vocoder", "Vocoder", "Carrier"],
        ["Revamp", "Revamp", "HP"],
        ["Werkstatt", "Werkstatt", "Playground"],
        ["NeuralAmp", "Tone3000", "Local NAM model"],
      ] as const;
      for (const [type, name, label] of cases) {
        const child = offEffect(type, "child", 0);
        const effect = nested ? composite("root", [child]) : child;
        const view = render(
          <EffectParams deckId="deck-a" effect={effect} onUpdate={noop} />
        );
        if (nested) {
          fireEvent.click(view.getByRole("button", { name }));
        }
        expect(view.getByText(label)).toBeTruthy();
        if (describeEffect(type).sidechain) {
          expect(
            view.getByRole("combobox", { name: "Sidechain input" })
          ).toBeTruthy();
        }
        if (type === "Revamp") {
          expect(view.getAllByRole("slider", { name: "Freq" })).toHaveLength(7);
          expect(view.getByRole("switch", { name: "HP enabled" })).toBeTruthy();
        }
        // Allow Werkstatt's declaration parser to finish before unmounting.
        // biome-ignore lint/performance/noAwaitInLoops: each render must settle before cleanup.
        await act(() => Promise.resolve());
        cleanup();
      }
    }
  );

  test("a Werkstatt draft stays until other source is applied", async () => {
    const effect = offEffect("Werkstatt", "w", 0);
    const show = (code: string) => (
      <EffectParams
        deckId="deck-a"
        effect={{ ...effect, code }}
        onUpdate={noop}
      />
    );
    const view = render(show("// one"));
    fireEvent.click(view.getByRole("button", { name: "Source editor" }));
    const source = () =>
      view.getByRole("textbox", {
        name: "JavaScript processor",
      });
    fireEvent.change(source(), { target: { value: "// draft" } });
    view.rerender(show("// one"));
    expect(source()).toHaveProperty("value", "// draft");
    view.rerender(show("// two"));
    expect(source()).toHaveProperty("value", "// two");
    await act(() => Promise.resolve());
  });

  test.each(["deck", "node"])(
    "%s MIDI targets keep every chain and effect identity at two levels",
    (mode) => {
      const children = [
        offEffect("Compressor", "comp", 0),
        offEffect("Revamp", "eq", 1),
      ];
      const inner = composite("inner", children);
      const root = composite("root", [inner]);
      const prefix = mode === "node" ? "node:root" : "deck-b:effect:root";
      const childPrefix = `${prefix}:chain:${root.chains[0]?.id}:effect:inner:chain:${inner.chains[0]?.id}:effect`;
      const view = render(
        <EffectParams
          deckId="deck-b"
          effect={root}
          effectId="root"
          midiTargetPrefix={mode === "node" ? prefix : undefined}
          onUpdate={noop}
        />
      );
      for (const name of ["FX Composite", "Compressor", "Revamp"]) {
        fireEvent.click(view.getByRole("button", { name }));
      }
      const targets = [
        ...view.container.querySelectorAll("[data-midi-target]"),
      ].map((element) => element.getAttribute("data-midi-target"));
      expect(targets).toContain(`${childPrefix}:comp:threshold`);
      expect(targets).toContain(`${childPrefix}:comp:dryWet`);
      expect(targets).toContain(`${childPrefix}:eq:highPass.frequency`);
      expect(targets).toContain(`${childPrefix}:eq:dryWet`);
      expect(new Set(targets).size).toBe(targets.length);
      expect(targets.every((target) => target?.startsWith(`${prefix}:`))).toBe(
        true
      );
    }
  );

  test("nested edits, bypass and removal preserve siblings and expansion", async () => {
    const compressor = offEffect("Compressor", "comp", 1);
    const gate = offEffect("Gate", "gate", 0);
    const inner = composite("inner", [compressor, gate]);
    const root = composite("root", [inner]);
    const onUpdate = mock((_patch: Partial<EffectConfig>) => undefined);
    const view = render(
      <StatefulEditor deckId="deck-a" initial={root} onUpdate={onUpdate} />
    );
    fireEvent.click(view.getByRole("button", { name: "FX Composite" }));
    const headers = view
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(headers.indexOf("Gate")).toBeLessThan(headers.indexOf("Compressor"));
    fireEvent.click(view.getByRole("button", { name: "Compressor" }));
    fireEvent.keyDown(view.getByRole("slider", { name: "Threshold" }), {
      key: "ArrowUp",
    });
    const lastInner = () => {
      const patch = present(onUpdate.mock.calls.at(-1)?.[0]);
      expect(partOf(patch, "chains", 1)).toEqual(root.chains[1]);
      const container = partOf(patch, "chains", 0, "effects", 0);
      if (!isComposite(container)) {
        throw new Error("The inner split is gone");
      }
      return container;
    };
    let updated = lastInner();
    expect(updated.chains[0]?.effects[0]).toMatchObject({
      id: "comp",
      // A hundredth of its travel.
      threshold: expect.closeTo(-9.4, 6),
    });
    expect(updated.chains[0]?.effects[1]).toEqual(gate);
    fireEvent.click(view.getByRole("combobox", { name: "Sidechain input" }));
    await act(() => jest.advanceTimersByTimeAsync(20));
    const deckB = view.getByRole("option", { name: "Deck B" });
    fireEvent.pointerDown(deckB);
    fireEvent.click(deckB);
    expect(lastInner().chains[0]?.effects[0]).toMatchObject({
      sidechain: { channelId: "deck-b" },
    });
    fireEvent.click(view.getByRole("switch", { name: "Compressor enabled" }));
    expect(lastInner().chains[0]?.effects[0]?.enabled).toBe(
      !compressor.enabled
    );
    expect(
      view
        .getByRole("button", { name: "Compressor" })
        .getAttribute("aria-expanded")
    ).toBe("true");
    fireEvent.click(view.getByRole("button", { name: "Compressor" }));
    expect(view.queryByRole("slider", { name: "Threshold" })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Compressor" }));
    expect(
      view.getByRole("combobox", { name: "Sidechain input" }).textContent
    ).toContain("Deck B");
    fireEvent.click(view.getByRole("button", { name: "Remove Compressor" }));
    updated = lastInner();
    expect(updated.chains[0]?.effects).toEqual([{ ...gate, order: 0 }]);
    expect(view.queryByRole("button", { name: "Compressor" })).toBeNull();
  });

  test("an Autotune added to a branch starts chromatic, as on a deck", () => {
    const onUpdate = mock((_patch: Partial<EffectConfig>) => undefined);
    const view = render(
      <EffectParams effect={composite("root", [])} onUpdate={onUpdate} />
    );
    fireEvent.click(
      present(
        view.getAllByRole("button", {
          name: "Add nested effect",
        })[0]
      )
    );
    fireEvent.click(
      view.getByRole("gridcell", {
        name: (name) => name.startsWith("Autotune "),
      })
    );
    expect(onUpdate).toHaveBeenLastCalledWith({
      chains: [
        expect.objectContaining({
          effects: [expect.objectContaining({ enabled: false, scale: 0 })],
        }),
        expect.anything(),
      ],
    });
  });

  test("nested containers retain the depth limit through the shared renderer", () => {
    const root = composite("root", [composite("inner", [])]);
    const view = render(
      <EffectParams
        depth={MAX_EFFECT_TREE_DEPTH - 2}
        effect={root}
        onUpdate={noop}
      />
    );
    fireEvent.click(view.getByRole("button", { name: "FX Composite" }));
    const addButtons = view.getAllByRole("button", {
      name: "Add nested effect",
    });
    // The inner container is at depth 7: leaves remain allowed, containers do not.
    fireEvent.click(present(addButtons[0]));
    expect(view.getByRole("dialog")).toBeTruthy();
    expect(
      view.queryByRole("gridcell", {
        name: (name) => name.startsWith("Stereo Split"),
      })
    ).toBeNull();
    expect(
      view.getByRole("gridcell", {
        name: (name) => name.startsWith("Compressor "),
      })
    ).toBeTruthy();
    cleanup();
    const atLimit = render(
      <EffectParams
        depth={MAX_EFFECT_TREE_DEPTH - 1}
        effect={root}
        onUpdate={noop}
      />
    );
    fireEvent.click(atLimit.getByRole("button", { name: "FX Composite" }));
    // Only the two root chains can add effects; the inner chains are at depth 8.
    expect(
      atLimit.getAllByRole("button", { name: "Add nested effect" })
    ).toHaveLength(2);
  });
});

function drag(slider: HTMLElement, type: string, clientY: number) {
  fireEvent(
    slider,
    new dom.window.PointerEvent(type, {
      bubbles: true,
      buttons: 1,
      cancelable: true,
      clientY,
      pointerId: 1,
    })
  );
}

describe("ParamSlider", () => {
  test("frequency knobs sweep logarithmically, so bass is a short drag away", () => {
    const onChange = mock((_value: number) => undefined);
    const view = render(
      <ParamSlider
        defaultValue={20}
        formatKey="frequency"
        label="Freq"
        max={20_000}
        min={20}
        onChange={onChange}
        step={1}
        value={20}
      />
    );
    const slider = view.getByRole("slider", { name: "Freq" });

    drag(slider, "pointerdown", 200);
    drag(slider, "pointermove", 190);

    const [value] = onChange.mock.calls.at(-1) ?? [];
    expect(value).toBeGreaterThan(20);
    expect(value).toBeLessThan(200);
  });
});
