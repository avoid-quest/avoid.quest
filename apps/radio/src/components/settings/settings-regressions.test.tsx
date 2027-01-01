/** biome-ignore-all lint/performance/noJsxPropsBind: Test harnesses record component interactions. */
import {
  afterEach,
  beforeEach,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";

import { radiosCollection } from "@/lib/collections/radios";
import {
  initializeSettings,
  setPlayerMode,
  settingsCollection,
} from "@/lib/collections/settings";
import { modeLifecycleRequests } from "@/lib/mode-lifecycle-requests";
import { standIn } from "@/lib/test-values";

import { installSettingsTestDom } from "./settings-test-dom";

const noop = () => undefined;

const dom = installSettingsTestDom();
class ResizeObserverStub {
  observe = mock(() => undefined);
  unobserve = mock(() => undefined);
  disconnect = mock(() => undefined);
}
Object.defineProperty(globalThis, "ResizeObserver", {
  configurable: true,
  value: ResizeObserverStub,
});
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: () => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    matches: false,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  }),
});
Object.defineProperty(globalThis, "__APP_VERSION__", {
  configurable: true,
  value: "test",
});
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- The real one is the server's and needs `cloudflare:workers`; the build gives a browser its own.
void mock.module("@/utils/station-page.functions", () => ({
  stationPage: ({ data: { url } }: { data: { url: string } }) =>
    Promise.resolve({
      data: {
        description: "",
        logoUrl: "",
        name: url,
        streams: [{ label: "Live", url: `${url}/live.mp3` }],
      },
      ok: true,
    }),
}));
// React DOM checks for input events when it loads, and next-themes for a browser, so they load after the DOM.
const { act, cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");
const { AudioKnob: Knob, Drawer } = await import("@avoid.quest/ui");
const { RadioFromUrlTab } = await import("./radio-from-url-tab");
const { SettingsForm } = await import("./settings-form");
const { ModeSelect } = await import("./mode-select");
// The tabs load when they are opened, and the test clock doesn't wait for a real import.
await Promise.all([
  import("./audio-settings"),
  import("./import-export"),
  import("./midi-settings"),
  import("./radio-management"),
]);
const { useTheme } = await import("next-themes");
const { ThemeProvider } = await import("../theme/theme-provider");

beforeEach(async () => {
  await initializeSettings();
  setPlayerMode("node");
  jest.useFakeTimers();
});
afterEach(async () => {
  cleanup();
  // What was open leaves the history a moment later. The next test starts after that.
  await act(() => jest.advanceTimersByTimeAsync(40));
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  await radiosCollection.stateWhenReady();
  for (const collection of [radiosCollection, settingsCollection] as const) {
    for (const id of collection.state.keys()) {
      collection.delete(id);
    }
  }
});

function renderForm(defaultTab: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Drawer open>
        <SettingsForm defaultTab={defaultTab} />
      </Drawer>
    </QueryClientProvider>
  );
}

test("changing the website requires a refetch; manual field edits still save", async () => {
  const view = render(<RadioFromUrlTab onSuccess={() => undefined} />);
  const source = view.getByPlaceholderText("https://example-radio.com");
  fireEvent.change(source, { target: { value: "https://a.test" } });
  fireEvent.click(view.getByRole("button", { name: "Fetch" }));
  await view.findByRole("button", { name: "Add station" });
  fireEvent.change(source, { target: { value: "https://b.test" } });
  expect(view.queryByRole("button", { name: "Add station" })).toBeNull();
  expect(radiosCollection.state.size).toBe(0);
  fireEvent.click(view.getByRole("button", { name: "Fetch" }));
  await view.findByRole("button", { name: "Add station" });
  fireEvent.change(view.getByLabelText("Name", { exact: false }), {
    target: { value: "My station" },
  });
  fireEvent.click(view.getByRole("button", { name: "Add station" }));
  await waitFor(() => expect(radiosCollection.state.size).toBe(1));
  expect([...radiosCollection.state.values()]).toMatchObject([
    {
      name: "My station",
      streamUrl: "https://b.test/live.mp3",
      websiteUrl: "https://b.test",
    },
  ]);
});

test("every settings tab controls a labelled panel and Data retains its draft", async () => {
  const view = renderForm("import");
  const link = () => view.getByRole("textbox", { name: "Share link" });
  await waitFor(link);
  fireEvent.change(link(), { target: { value: "https://radio.test/draft" } });
  for (const tab of view.getAllByRole("tab")) {
    const panel = document.getElementById(
      tab.getAttribute("aria-controls") ?? ""
    );
    expect(panel?.getAttribute("role")).toBe("tabpanel");
    expect(panel?.getAttribute("aria-labelledby")).toBe(tab.id);
  }
  fireEvent.click(view.getByRole("tab", { name: "Export" }));
  expect(
    await view.findByRole("button", { name: "Download backup" })
  ).toBeTruthy();
  expect(view.queryByRole("textbox", { name: "Share link" })).toBeNull();
  fireEvent.click(view.getByRole("tab", { name: "Import" }));
  await waitFor(() =>
    expect(view.getByDisplayValue("https://radio.test/draft")).toBe(link())
  );
  fireEvent.keyDown(view.getByRole("tab", { name: "Import" }), {
    key: "ArrowRight",
  });
  // Panels remain addressable after a selection change as well.
  for (const tab of view.getAllByRole("tab")) {
    expect(
      document.getElementById(tab.getAttribute("aria-controls") ?? "")
    ).toBeTruthy();
  }
});

const tabs = () => {
  const view = renderForm("general");
  const names = view.getAllByRole("tab").map((tab) => tab.textContent);
  view.unmount();
  return names;
};

test("an iPad, where no browser has MIDI, gets no tab for it", () => {
  expect(tabs()).toContain("MIDI");
  const { navigator } = globalThis;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      maxTouchPoints: 5,
      userAgent: "(Macintosh; Intel Mac OS X 10_15_7) Version/26.1 Safari",
    },
  });
  try {
    expect(tabs()).toEqual(["General", "Radios", "Playback", "Data"]);
  } finally {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: navigator,
    });
  }
});

test.each(["commit", "rollback"])(
  "mode request is busy immediately, delays its spinner, and %ss selection",
  async (result) => {
    const asked = Promise.withResolvers<void>();
    const change = Promise.withResolvers<void>();
    const requestMode = spyOn(
      modeLifecycleRequests,
      "requestMode"
    ).mockImplementation(() => {
      asked.resolve();
      return change.promise;
    });
    try {
      const view = render(<ModeSelect />);
      const dj = view.getByRole("button", { name: "DJ" });
      fireEvent.click(dj);
      expect(dj.getAttribute("aria-busy")).toBe("true");
      expect(
        view.getByRole("button", { name: "Node" }).getAttribute("aria-pressed")
      ).toBe("true");
      expect(view.queryByRole("status")).toBeNull();
      await view.findByRole("status", { name: "Loading" });
      // The mode is asked for once its real screen has loaded, which takes as long as it takes.
      await act(() => asked.promise);
      await act(async () => {
        await Promise.resolve();
        if (result === "commit") {
          setPlayerMode("dj");
          change.resolve();
        } else {
          change.reject(new Error("Failed"));
        }
      });
      expect(view.queryByRole("status")).toBeNull();
      expect(dj.hasAttribute("aria-busy")).toBe(false);
      expect(
        view
          .getByRole("button", { name: result === "commit" ? "DJ" : "Node" })
          .getAttribute("aria-pressed")
      ).toBe("true");
    } finally {
      requestMode.mockRestore();
    }
  }
);

test.each(["linear", "log"] as const)(
  "%s knob does not jump when Shift changes during a drag",
  (scale) => {
    function Harness() {
      const [value, setValue] = useState(1);
      return (
        <Knob
          label="Gain"
          max={2}
          min={0.5}
          onChange={setValue}
          scale={scale}
          step={0.001}
          value={value}
        />
      );
    }
    const view = render(<Harness />);
    const knob = view.getByRole("slider", { name: "Gain" });
    Object.defineProperty(knob, "setPointerCapture", {
      value: () => undefined,
    });
    const pointer = (type: string, clientY: number, shiftKey = false) =>
      fireEvent(
        knob,
        new dom.window.PointerEvent(type, {
          bubbles: true,
          button: 0,
          clientY,
          pointerId: 1,
          shiftKey,
        })
      );
    pointer("pointerdown", 100);
    pointer("pointermove", 82);
    const normal = Number(knob.getAttribute("aria-valuenow"));
    pointer("pointermove", 82, true);
    expect(Number(knob.getAttribute("aria-valuenow"))).toBe(normal);
    pointer("pointermove", 64, true);
    const fine = Number(knob.getAttribute("aria-valuenow"));
    expect(fine).toBeGreaterThan(normal);
    pointer("pointermove", 64, false);
    expect(Number(knob.getAttribute("aria-valuenow"))).toBe(fine);
    pointer("pointermove", 46, false);
    expect(Number(knob.getAttribute("aria-valuenow")) - fine).toBeGreaterThan(
      fine - normal
    );
    pointer("pointerup", 46);
  }
);

const tooltipContent = () =>
  document.querySelector('[data-slot="tooltip-content"]');

test("tooltips delay hover, share the skip delay, and show keyboard descriptions promptly", async () => {
  const { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } =
    await import("@avoid.quest/ui");
  const view = render(
    <TooltipProvider delay={300}>
      <Tooltip disableHoverablePopup>
        <TooltipTrigger>First</TooltipTrigger>
        <TooltipContent>First description</TooltipContent>
      </Tooltip>
      <Tooltip disableHoverablePopup>
        <TooltipTrigger>Second</TooltipTrigger>
        <TooltipContent>Second description</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
  const first = view.getByRole("button", { name: "First" });
  const second = view.getByRole("button", { name: "Second" });
  fireEvent.pointerEnter(first, { pointerType: "mouse" });
  fireEvent(first, new dom.window.MouseEvent("mouseenter"));
  fireEvent.mouseMove(first);
  expect(tooltipContent()).toBeNull();
  await waitFor(() =>
    expect(tooltipContent()?.textContent).toBe("First description")
  );
  fireEvent(first, new dom.window.MouseEvent("mouseleave"));
  fireEvent.pointerEnter(second, { pointerType: "mouse" });
  fireEvent(second, new dom.window.MouseEvent("mouseenter"));
  fireEvent.mouseMove(second);
  await waitFor(
    () => expect(tooltipContent()?.textContent).toBe("Second description"),
    {
      timeout: 150,
    }
  );
  view.unmount();
  const fallback = render(
    <Tooltip>
      <TooltipTrigger>Outside provider</TooltipTrigger>
      <TooltipContent>Keyboard description</TooltipContent>
    </Tooltip>
  );
  const trigger = fallback.getByRole("button", { name: "Outside provider" });
  const matches = spyOn(trigger, "matches").mockReturnValue(true);
  await act(async () => {
    trigger.focus();
    await Promise.resolve();
  });
  matches.mockRestore();
  expect(tooltipContent()?.textContent).toBe("Keyboard description");
});

test("browser chrome follows resolved light/dark/system theme changes", async () => {
  const style = spyOn(globalThis, "getComputedStyle").mockImplementation(() =>
    standIn<CSSStyleDeclaration>({
      backgroundColor: document.documentElement.classList.contains("dark")
        ? "rgb(7, 7, 9)"
        : "rgb(251, 251, 252)",
    })
  );
  let setTheme: ReturnType<typeof useTheme>["setTheme"] = noop;
  const Choice = () => {
    ({ setTheme } = useTheme());
    return null;
  };
  const choose = (theme: string) =>
    act(async () => {
      setTheme(theme);
      await Promise.resolve();
    });
  try {
    // As the page has it. The system's own is light here.
    render(
      <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
        <Choice />
      </ThemeProvider>
    );
    // The class comes in an effect of its own, after the first reading.
    await act(() => Promise.resolve());
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]'
    );
    expect(meta?.content).toBe("rgb(7, 7, 9)");
    await choose("light");
    expect(meta?.content).toBe("rgb(251, 251, 252)");
    await choose("dark");
    expect(meta?.content).toBe("rgb(7, 7, 9)");
    await choose("system");
    expect(meta?.content).toBe("rgb(251, 251, 252)");
    expect(document.querySelectorAll('meta[name="theme-color"]')).toHaveLength(
      1
    );
  } finally {
    style.mockRestore();
  }
});
