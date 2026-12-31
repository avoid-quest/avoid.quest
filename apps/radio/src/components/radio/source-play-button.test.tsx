import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";

import { act, cleanup, fireEvent, render } from "@testing-library/react";

import { installAnimationTestEnvironment } from "./dj/shared/animation-test-utils";

const importing = installAnimationTestEnvironment();
const { SourcePlayButton } = await import("./source-play-button");
importing.restore();

let environment: ReturnType<typeof installAnimationTestEnvironment>;
beforeEach(() => {
  environment = installAnimationTestEnvironment();
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  environment.restore();
});

const button = (isLoading: boolean, isPlaying: boolean, press = () => {}) => (
  <SourcePlayButton
    isLoading={isLoading}
    isPlaying={isPlaying}
    label="deck A"
    onClick={press}
  />
);
const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

test("a quick start doesn't flicker, a slow one shows and can be stopped", async () => {
  const press = mock(() => undefined);
  const view = render(button(false, false, press));
  const name = () => view.getByRole("button").getAttribute("aria-label");
  expect(name()).toBe("Play deck A");
  view.rerender(button(true, true, press));
  expect(name()).toBe("Pause deck A");
  await wait(299);
  expect(name()).toBe("Pause deck A");
  view.rerender(button(false, true, press));
  await wait(200);
  expect(name()).toBe("Pause deck A");

  // A source that isn't said to play yet answers the press all the same.
  view.rerender(button(true, false, press));
  expect(name()).toBe("Pause deck A");
  await wait(320);
  expect(name()).toBe("Cancel deck A");
  expect(view.getByRole("button").getAttribute("aria-busy")).toBe("true");
  fireEvent.click(view.getByRole("button"));
  expect(press).toHaveBeenCalledTimes(1);
  view.rerender(button(false, false, press));
  expect(name()).toBe("Play deck A");
  // The next wait starts anew.
  view.rerender(button(true, true, press));
  expect(name()).toBe("Pause deck A");
});
