import { afterAll, expect, test } from "bun:test";

import { installAnimationTestEnvironment } from "../radio/dj/shared/animation-test-utils";

const environment = installAnimationTestEnvironment();
// React DOM checks for input events when it loads, so it loads after the DOM.
const { cleanup, render } = await import("@testing-library/react");
const { EffectPicker } = await import("./effect-picker");

const noop = () => undefined;

afterAll(() => {
  cleanup();
  environment.restore();
});

test("the picker's dialog chooses the focus, so that a finger doesn't open the keyboard", () => {
  render(<EffectPicker onClose={noop} onSelect={noop} />);
  // The dialog moves the focus a moment later; an `autoFocus` has it by now.
  expect(document.activeElement).toBe(document.body);
});
