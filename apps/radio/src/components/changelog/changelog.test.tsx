import { afterEach, beforeEach, describe, expect, test } from "bun:test";
// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";
import type { ChangelogEntry } from "@/lib/changelog";

if (process.env.AVOID_QUEST_CHANGELOG_TEST) {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "https://radio.test",
  });
  Object.defineProperty(dom.window.navigator, "userAgent", {
    configurable: true,
    value: "Mozilla/5.0",
  });

  class ObserverStub {
    observe() {
      // The popover's position is irrelevant here.
    }
    unobserve() {
      // No measurements to release.
    }
    disconnect() {
      // No measurements to release.
    }
  }

  for (const [key, value] of Object.entries({
    CustomEvent: dom.window.CustomEvent,
    DocumentFragment: dom.window.DocumentFragment,
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    getComputedStyle: dom.window.getComputedStyle,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    KeyboardEvent: dom.window.KeyboardEvent,
    localStorage: dom.window.localStorage,
    MutationObserver: dom.window.MutationObserver,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    navigator: dom.window.navigator,
    PointerEvent: dom.window.PointerEvent,
    ResizeObserver: ObserverStub,
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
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

  // JSDOM's nwsapi throws on `:focus-visible`, which makes Base UI treat every
  // focus as keyboard focus. Return false by default so `focusByKeyboard` tests
  // real browser `:focus-visible` behavior.
  const originalMatches = dom.window.HTMLElement.prototype.matches;
  dom.window.HTMLElement.prototype.matches = function matches(
    selector: string
  ) {
    if (selector === ":focus-visible") {
      return false;
    }
    return originalMatches.call(this, selector);
  };

  // Base UI picks its layout effect when it loads, so it loads after the DOM.
  const { act, cleanup, fireEvent, render } = await import(
    "@testing-library/react"
  );
  const { Changelog } = await import("./changelog");

  const KEY = "test-changelog-seen";
  const ENTRIES: ChangelogEntry[] = [
    { date: "2026-09-20T12:00:00Z", id: "b", text: "Node mode" },
    { date: "2026-09-07T12:00:00Z", id: "a", text: "Metadata preview" },
  ];

  /** Lets Radix's zero-delay tooltip timers run. */
  function settle() {
    return act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }

  /** JSDOM never matches :focus-visible; this makes the trigger's focus count as keyboard focus. */
  function focusByKeyboard(trigger: HTMLElement) {
    const matches = trigger.matches.bind(trigger);
    Object.defineProperty(trigger, "matches", {
      value: (selector: string) =>
        selector === ":focus-visible" || matches(selector),
    });
    act(() => trigger.focus());
  }

  /** Queries cover document.body, where the list is portalled. */
  function renderChangelog(entries = ENTRIES) {
    const view = render(<Changelog entries={entries} storageKey={KEY} />);
    return { ...view, trigger: view.getByRole("button") };
  }

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(cleanup);

  describe("Changelog", () => {
    test("flags changes after the last visit and marks them seen on open", () => {
      localStorage.setItem(KEY, "2026-09-10T00:00:00Z");
      const { getByText, trigger } = renderChangelog();
      expect(trigger.getAttribute("aria-label")).toBe("What's new (unread)");

      fireEvent.click(trigger);

      expect(getByText("Node mode").textContent).toBe("New: Node mode");
      expect(getByText("Metadata preview").textContent).toBe(
        "Metadata preview"
      );
      expect(localStorage.getItem(KEY)).toBe("2026-09-20T12:00:00Z");
      expect(trigger.getAttribute("aria-label")).toBe("What's new");
    });

    test("shows the dot, but flags nothing, for a browser that never looked", () => {
      const { queryByText, trigger } = renderChangelog();
      expect(trigger.getAttribute("aria-label")).toBe("What's new (unread)");

      fireEvent.click(trigger);

      expect(queryByText("New:", { exact: false })).toBeNull();
      expect(localStorage.getItem(KEY)).toBe("2026-09-20T12:00:00Z");
    });

    test("never moves a later mark back", () => {
      localStorage.setItem(KEY, "2026-09-30T00:00:00Z");
      const { trigger } = renderChangelog();
      expect(trigger.getAttribute("aria-label")).toBe("What's new");

      fireEvent.click(trigger);

      expect(localStorage.getItem(KEY)).toBe("2026-09-30T00:00:00Z");
    });

    test("says so when there is nothing to list", () => {
      const { getByText, trigger } = renderChangelog([]);
      fireEvent.click(trigger);
      expect(getByText("Nothing new yet.")).toBeTruthy();
    });

    test("names itself on keyboard focus, not on focus handed back after a click", async () => {
      const { trigger } = renderChangelog();
      const tooltipContent = () =>
        document.querySelector('[data-slot="tooltip-content"]');

      act(() => trigger.focus());
      await settle();
      expect(tooltipContent()).toBeNull();

      act(() => trigger.blur());
      focusByKeyboard(trigger);
      await settle();
      expect(tooltipContent()?.textContent).toBe("What's new");
    });

    test("keeps its tooltip hidden while the list is open and after it closes", async () => {
      const { trigger } = renderChangelog();
      const tooltipContent = () =>
        document.querySelector('[data-slot="tooltip-content"]');
      fireEvent.click(trigger);

      fireEvent.pointerMove(trigger, { pointerType: "mouse" });
      await settle();
      expect(tooltipContent()).toBeNull();

      fireEvent.pointerLeave(trigger, { pointerType: "mouse" });
      fireEvent.keyDown(document.body, { key: "Escape" });
      await settle();
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(tooltipContent()).toBeNull();
    });
  });
} else {
  test("Changelog tooltip and popover regressions (isolated Base UI env)", async () => {
    const child = Bun.spawn([process.execPath, "test", import.meta.path], {
      env: { ...process.env, AVOID_QUEST_CHANGELOG_TEST: "1" },
      stderr: "pipe",
      stdout: "pipe",
      timeout: 15_000,
    });
    const [stderr, exitCode] = await Promise.all([
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect({ errors: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
      errors: "",
      exitCode: 0,
    });
  }, 20_000);
}
