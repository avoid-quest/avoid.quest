import { afterAll, afterEach, beforeEach, expect, jest, test } from "bun:test";

import { OPENDAW_EFFECTS } from "@avoid.quest/media/opendaw";

import { installAnimationTestEnvironment } from "../radio/dj/shared/animation-test-utils";

const environment = installAnimationTestEnvironment();
// React DOM checks for input events when it loads, so it loads after the DOM.
const { act, cleanup, fireEvent, render } =
  await import("@testing-library/react");
const { EffectPicker } = await import("./effect-picker");

const noop = () => undefined;

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(async () => {
  cleanup();
  // The dialog gives back the focus and its step in the history a moment later, and needs the page for both.
  await act(() => jest.advanceTimersByTimeAsync(40));
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});
afterAll(() => environment.restore());

test("the picker's dialog chooses the focus, so that a finger doesn't open the keyboard", () => {
  render(<EffectPicker onClose={noop} onSelect={noop} />);
  // The dialog moves the focus a moment later; an `autoFocus` has it by now.
  expect(document.activeElement).toBe(document.body);
});

test("lists all that openDAW has, and finds an effect by what openDAW calls it", () => {
  const page = render(<EffectPicker onClose={noop} onSelect={noop} />);
  const names = () =>
    page.getAllByRole("heading", { level: 3 }).map((each) => each.textContent);
  expect(names()).toEqual(OPENDAW_EFFECTS.map(({ name }) => name));

  fireEvent.input(page.getByRole("combobox"), {
    target: { value: "graphical eq" },
  });
  expect(names()).toEqual(["Revamp"]);

  // Corrode's description speaks of a delay, and comes before it.
  fireEvent.input(page.getByRole("combobox"), { target: { value: "delay" } });
  expect(names().slice(0, 2)).toEqual(["Delay", "Corrode"]);
});
