import { afterAll, expect, test } from "bun:test";

import { installAnimationTestEnvironment } from "../radio/dj/shared/animation-test-utils";

const environment = installAnimationTestEnvironment();
// React DOM checks for input events when it loads, so it loads after the DOM.
const { act, cleanup, render } = await import("@testing-library/react");
const { EffectPicker } = await import("./effect-picker");

const noop = () => undefined;

afterAll(async () => {
  cleanup();
  // The dialog gives back the focus and its step in the history a moment later, and needs the page for both.
  await act(() => Bun.sleep(40));
  environment.restore();
});

test("the picker's dialog chooses the focus, so that a finger doesn't open the keyboard", () => {
  render(<EffectPicker onClose={noop} onSelect={noop} />);
  // The dialog moves the focus a moment later; an `autoFocus` has it by now.
  expect(document.activeElement).toBe(document.body);
});
