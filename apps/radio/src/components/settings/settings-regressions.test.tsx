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

import { installSettingsTestDom } from "./settings-test-dom";

if (process.env.AVOID_QUEST_SETTINGS_REGRESSION) {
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
  const { act, cleanup, fireEvent, render, waitFor } =
    await import("@testing-library/react");
  const { useState } = await import("react");
  const { AudioKnob: Knob, Drawer } = await import("@avoid.quest/ui");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({
      addEventListener: () => undefined,
      matches: false,
      removeEventListener: () => undefined,
    }),
  });
  Object.defineProperty(globalThis, "__APP_VERSION__", {
    configurable: true,
    value: "test",
  });
  const stored = { mode: "node" };
  let resolvedTheme = "dark";
  const setTheme = mock(() => undefined);
  void mock.module("next-themes", () => ({
    ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
    useTheme: () => ({ resolvedTheme, setTheme, theme: resolvedTheme }),
  }));
  void mock.module("@/lib/hooks/use-settings", () => ({
    useSettings: () => ({
      data: { player: { mode: stored.mode, restoreStateOnLoad: true } },
      isReady: true,
    }),
  }));
  void mock.module("@/lib/use-mode-transition-snapshot", () => ({
    useModeTransitionSnapshot: () => ({ phase: "idle", requestedMode: null }),
  }));
  const change = {
    asked: Promise.withResolvers<void>(),
    fail: () => undefined as void,
    finish: () => undefined as void,
  };
  void mock.module("@/lib/mode-lifecycle-requests", () => ({
    modeLifecycleRequests: {
      requestMode: () =>
        new Promise<void>((resolve, reject) => {
          change.finish = resolve;
          change.fail = () => reject(new Error("Failed"));
          change.asked.resolve();
        }),
    },
  }));
  void mock.module("./radio-management", () => ({
    LoadingFallback: () => <div>Loading</div>,
    RadioManagement: () => <div>Radios</div>,
  }));
  void mock.module("./audio-settings", () => ({
    AudioSettings: () => <div>Audio</div>,
  }));
  void mock.module("./midi-settings", () => ({
    MidiSettings: () => <div>MIDI</div>,
  }));
  void mock.module("@/lib/collections", () => ({
    setRestoreStateOnLoad: () => undefined,
  }));
  void mock.module("@/lib/settings", () => ({
    resetAllSettings: () => Promise.resolve(),
  }));
  // This remains one instance across the Data subtabs, as the real import draft does.
  void mock.module("./import-export", () => ({
    ImportExport: ({ activePanel }: { activePanel: string }) => {
      const [count, setCount] = useState(0);
      return (
        <button onClick={() => setCount(count + 1)} type="button">
          {activePanel} draft {count}
        </button>
      );
    },
  }));
  const save = mock((_input: unknown) =>
    Promise.resolve({ data: {}, ok: true })
  );
  void mock.module("@/lib/stations/external-station-workflow", () => ({
    stationIntake: { save },
  }));
  void mock.module("@/lib/stations/station-save-notification", () => ({
    notifyStationSave: () => undefined,
  }));
  void mock.module("./radio-field-preview", () => ({
    RadioFieldPreview: () => null,
  }));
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
  const { RadioFromUrlTab } = await import("./radio-from-url-tab");
  const { SettingsForm } = await import("./settings-form");
  const { ModeSelect } = await import("./mode-select");
  const { ThemeProvider } = await import("../theme/theme-provider");

  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    save.mockClear();
    stored.mode = "node";
  });

  test("changing the website requires a refetch; manual field edits still save", async () => {
    const view = render(<RadioFromUrlTab onSuccess={() => undefined} />);
    const source = view.getByPlaceholderText("https://example-radio.com");
    fireEvent.change(source, { target: { value: "https://a.test" } });
    fireEvent.click(view.getByRole("button", { name: "Fetch" }));
    await view.findByRole("button", { name: "Add station" });
    fireEvent.change(source, { target: { value: "https://b.test" } });
    expect(view.queryByRole("button", { name: "Add station" })).toBeNull();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Fetch" }));
    await view.findByRole("button", { name: "Add station" });
    fireEvent.change(view.getByLabelText("Name", { exact: false }), {
      target: { value: "My station" },
    });
    fireEvent.click(view.getByRole("button", { name: "Add station" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        fields: {
          description: "",
          logoUrl: "",
          name: "My station",
          streamUrl: "https://b.test/live.mp3",
          websiteUrl: "https://b.test",
        },
        origin: "website",
      })
    );
  });

  test("every settings tab controls a labelled panel and Data retains its draft", async () => {
    const view = render(
      <Drawer open>
        <SettingsForm defaultTab="import" />
      </Drawer>
    );
    const draft = await view.findByRole("button", { name: "import draft 0" });
    for (const tab of view.getAllByRole("tab")) {
      const panel = document.getElementById(
        tab.getAttribute("aria-controls") ?? ""
      );
      expect(panel?.getAttribute("role")).toBe("tabpanel");
      expect(panel?.getAttribute("aria-labelledby")).toBe(tab.id);
    }
    fireEvent.click(draft);
    fireEvent.click(view.getByRole("tab", { name: "Export" }));
    expect(
      await view.findByRole("button", { name: "export draft 1" })
    ).toBeTruthy();
    fireEvent.click(view.getByRole("tab", { name: "Import" }));
    expect(
      await view.findByRole("button", { name: "import draft 1" })
    ).toBeTruthy();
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

  test("an iPad, where no browser has MIDI, gets no tab for it", () => {
    const tabs = () => {
      const view = render(
        <Drawer open>
          <SettingsForm defaultTab="general" />
        </Drawer>
      );
      const names = view.getAllByRole("tab").map((tab) => tab.textContent);
      view.unmount();
      return names;
    };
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
      change.asked = Promise.withResolvers();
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
      await act(() => change.asked.promise);
      await act(async () => {
        await Promise.resolve();
        if (result === "commit") {
          stored.mode = "dj";
          change.finish();
        } else {
          change.fail();
        }
      });
      expect(view.queryByRole("status")).toBeNull();
      expect(dj.hasAttribute("aria-busy")).toBe(false);
      expect(
        view
          .getByRole("button", { name: result === "commit" ? "DJ" : "Node" })
          .getAttribute("aria-pressed")
      ).toBe("true");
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
    const tooltipContent = () =>
      document.querySelector('[data-slot="tooltip-content"]');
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
    const style = spyOn(globalThis, "getComputedStyle").mockImplementation(
      () =>
        ({
          backgroundColor: document.documentElement.classList.contains("dark")
            ? "rgb(7, 7, 9)"
            : "rgb(251, 251, 252)",
        }) as CSSStyleDeclaration
    );
    try {
      resolvedTheme = "dark";
      document.documentElement.classList.add("dark");
      const view = render(
        <ThemeProvider>
          <div />
        </ThemeProvider>
      );
      const meta = document.querySelector<HTMLMetaElement>(
        'meta[name="theme-color"]'
      );
      expect(meta?.content).toBe("rgb(7, 7, 9)");
      resolvedTheme = "light";
      view.rerender(
        <ThemeProvider>
          <div />
        </ThemeProvider>
      );
      await act(async () => {
        document.documentElement.classList.remove("dark");
        await Promise.resolve();
      });
      expect(meta?.content).toBe("rgb(251, 251, 252)");
      resolvedTheme = "dark";
      view.rerender(
        <ThemeProvider>
          <div />
        </ThemeProvider>
      );
      await act(async () => {
        document.documentElement.classList.add("dark");
        await Promise.resolve();
      });
      expect(meta?.content).toBe("rgb(7, 7, 9)");
      expect(
        document.querySelectorAll('meta[name="theme-color"]')
      ).toHaveLength(1);
    } finally {
      style.mockRestore();
    }
  });
} else {
  test("settings and control regressions (isolated module mocks)", async () => {
    const child = Bun.spawn([process.execPath, "test", import.meta.path], {
      env: { ...process.env, AVOID_QUEST_SETTINGS_REGRESSION: "1" },
      stderr: "pipe",
      stdout: "pipe",
      timeout: 5000,
    });
    const [stderr, exitCode] = await Promise.all([
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect({ errors: exitCode ? stderr : "", exitCode }).toEqual({
      errors: "",
      exitCode: 0,
    });
  });
}
