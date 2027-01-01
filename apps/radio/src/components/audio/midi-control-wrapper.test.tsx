import {
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { Profiler } from "react";

import { installAnimationTestEnvironment } from "@/components/radio/dj/shared/animation-test-utils";
import { offEffect } from "@/lib/audio/effects/effects.fixture";
import { getMidiControl } from "@/lib/midi";
import { createEffectMidiActions } from "@/lib/midi/effect-actions.fixture";

let MidiControlWrapper: (typeof import("./midi-control-wrapper"))["MidiControlWrapper"];
beforeAll(async () => {
  const environment = installAnimationTestEnvironment();
  ({ MidiControlWrapper } = await import("./midi-control-wrapper"));
  environment.restore();
});

let clock: ReturnType<typeof installAnimationTestEnvironment>;
beforeEach(() => {
  clock = installAnimationTestEnvironment();
  jest.useFakeTimers();
});
afterEach(async () => {
  cleanup();
  // A closed dialog takes its step out of the history, which the next page would still wait for.
  await act(() => jest.advanceTimersByTimeAsync(40));
  getMidiControl().cleanup();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  clock.restore();
});

test("effect parameter edits and another target's learning leave wrapped controls idle", () => {
  const control = getMidiControl();
  const effect = offEffect("Compressor", "compressor", 0);
  const binding = control.bindActions();
  const at = (threshold: number) =>
    createEffectMidiActions({
      change: () => undefined,
      deckId: "deck-a",
      tree: [{ ...effect, threshold }],
    });
  binding.update(at(0));
  const commits = mock(() => undefined);
  render(
    <Profiler id="wrapper" onRender={commits}>
      <MidiControlWrapper targetId="deck-a:volume">
        <span>Volume</span>
      </MidiControlWrapper>
    </Profiler>
  );
  const baseline = commits.mock.calls.length;
  for (let i = 0; i < 60; i += 1) {
    act(() => binding.update(at(-i)));
  }
  act(() => control.change({ targetId: "deck-b:volume", type: "start-learn" }));
  expect(commits.mock.calls.length).toBe(baseline);
  act(() => control.change({ targetId: "deck-a:volume", type: "start-learn" }));
  expect(commits.mock.calls.length).toBeGreaterThan(baseline);
});

test("a fader and a knob show where a MIDI knob stands that hasn't met their value", async () => {
  // Not above: they load the wrapper, which needs the environment of beforeAll.
  const [{ MixerCrossfader }, { MixerMaster }, { ChannelSlider }] =
    await Promise.all([
      import("@/components/radio/dj/mixer/mixer-crossfader"),
      import("@/components/radio/dj/mixer/mixer-master"),
      import("@/components/radio/dj/shared/channel-slider"),
    ]);
  const control = getMidiControl();
  const snapshots = spyOn(control, "getTargetSnapshot");
  const marksAt = (ghostValue?: number) => {
    const snapshot = { ghostValue, isLearning: false, mapping: undefined };
    snapshots.mockImplementation(() => snapshot);
    const view = render(
      <>
        <MixerCrossfader
          crossfadePosition={0.5}
          onCrossfadeChange={() => undefined}
        />
        <MixerMaster
          headphoneVolume={1}
          isCueActive
          masterVolume={1}
          onHeadphoneVolumeChange={() => undefined}
          onMasterVolumeChange={() => undefined}
        />
        <ChannelSlider
          formatValue={String}
          label="SPD"
          max={2}
          min={0.5}
          onChange={() => undefined}
          scale="log"
          step={0.01}
          targetId="deck-a:speed"
          value={0.5}
        />
      </>
    );
    const marks = [
      ...view.container.querySelectorAll('[data-slot$="-ghost"]'),
    ].map(
      (mark) => mark.getAttribute("style") ?? mark.getAttribute("transform")
    );
    view.unmount();
    return marks;
  };
  try {
    expect(marksAt()).toEqual([]);
    // A volume of 1 is all the way up, a speed of 1 in the middle.
    expect(marksAt(1)).toEqual([
      "left: 100%;",
      "rotate(135 18 18)",
      "bottom: 100%;",
      "rotate(0 18 18)",
    ]);
  } finally {
    snapshots.mockRestore();
  }
});

test("keyboard menu selection opens a labelled transform dialog and restores control focus", async () => {
  const control = getMidiControl();
  control.change({ presetId: "pioneer-ddj-200", type: "load-preset" });
  const view = render(
    <MidiControlWrapper targetId="deck-a:volume">
      <button type="button">Deck volume</button>
    </MidiControlWrapper>
  );
  const origin = view.getByRole("button", { name: "Deck volume" });
  act(() => origin.focus());
  // Browsers dispatch contextmenu for the keyboard context-menu command.
  fireEvent.contextMenu(origin);
  const edit = await view.findByRole("menuitem", { name: "Edit transform" });
  act(() => edit.focus());
  fireEvent.click(edit);
  act(() => clock.advance(16));
  const dialog = await view.findByRole("dialog", {
    name: "Edit MIDI transform",
  });
  const invert = view.getByRole("switch", { name: "Invert" });
  await waitFor(() => {
    act(() => clock.advance(16));
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
  act(() => invert.focus());
  fireEvent.keyDown(invert, { key: " " });
  // Space on a native button dispatches click; jsdom does not run browser default actions.
  fireEvent.click(invert);
  expect(
    control.getTargetSnapshot("deck-a:volume").mapping?.transform?.invert
  ).toBe(true);
  expect(fireEvent.keyDown(invert, { key: "Tab" })).toBe(true);
  const minimum = view.getByRole("slider", { name: "Transform minimum" });
  act(() => minimum.focus());
  fireEvent.keyDown(minimum, { key: "ArrowRight" });
  expect(
    control.getTargetSnapshot("deck-a:volume").mapping?.transform?.min
  ).toBeGreaterThan(0);
  expect(fireEvent.keyDown(minimum, { key: "Tab" })).toBe(true);
  const maximum = view.getByRole("slider", { name: "Transform maximum" });
  act(() => maximum.focus());
  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(maximum, { key: "Tab" });
  const curve = view.getByRole("combobox", { name: "Curve" });
  act(() => curve.focus());
  fireEvent.click(curve);
  act(() => clock.advance(16));
  expect(await view.findByRole("listbox")).toBeTruthy();
  const logarithmic = view.getByRole("option", { name: "Logarithmic" });
  fireEvent.pointerDown(logarithmic);
  fireEvent.click(logarithmic);
  await waitFor(() =>
    expect(
      control.getTargetSnapshot("deck-a:volume").mapping?.transform?.curve
    ).toBe("log")
  );
  fireEvent.keyDown(view.getByRole("button", { name: "Reset transform" }), {
    key: "Escape",
  });
  act(() => clock.advance(16));
  await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
  await waitFor(() => {
    act(() => clock.advance(16));
    expect(document.activeElement === origin).toBe(true);
  });
});
