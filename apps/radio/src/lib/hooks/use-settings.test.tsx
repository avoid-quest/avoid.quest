import { afterEach, beforeAll, expect, test } from "bun:test";

if (process.env.AVOID_QUEST_SUBSCRIPTION_REGRESSIONS) {
  const { useLiveQuery } = await import("@tanstack/react-db");
  const { act, cleanup, render, renderHook } =
    await import("@testing-library/react");
  // @ts-expect-error jsdom types are not installed in this workspace.
  const { JSDOM } = await import("jsdom");
  const { initializeSettings, setMainDelayMs, setPlayerMode } =
    await import("@/lib/collections/settings");
  const {
    addSessionRadio,
    removeSessionRadio,
    sessionRadiosCollection,
    toSessionRadio,
  } = await import("@/lib/collections/session-radios");
  const { radiosCollection } = await import("@/lib/collections/radios");
  const { createCollectionSelector } = await import("./collection-selector");
  const { useAllRadios, useEnabledRadios } = await import("./use-radios");
  const { useSessionRadios } = await import("./use-session-radios");
  const {
    useAudioSettings,
    useDelaySettings,
    usePlayerMode,
    usePlayerModeState,
  } = await import("./use-settings");
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://radio.test",
  });
  for (const [key, value] of Object.entries({
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    navigator: dom.window.navigator,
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

  beforeAll(initializeSettings);
  afterEach(cleanup);

  test("mode-only consumers ignore delays while audio and delay consumers update", async () => {
    await act(() => {
      setPlayerMode("single");
      setMainDelayMs(0);
    });
    const renders = { audio: 0, delay: 0, mode: 0, state: 0 };
    function Mode() {
      renders.mode += 1;
      return <span>{usePlayerMode()}</span>;
    }
    function State() {
      renders.state += 1;
      return <span>{usePlayerModeState().mode}</span>;
    }
    function Audio() {
      renders.audio += 1;
      return <span>{useAudioSettings().delay?.mainDelayMs}</span>;
    }
    function Delay() {
      renders.delay += 1;
      return <span>{useDelaySettings().mainDelayMs}</span>;
    }
    render(
      <>
        <Mode />
        <State />
        <Audio />
        <Delay />
      </>
    );
    const before = { ...renders };
    await act(() => {
      setMainDelayMs(100);
    });
    expect(renders.mode).toBe(before.mode);
    expect(renders.state).toBe(before.state);
    expect(renders.audio).toBeGreaterThan(before.audio);
    expect(renders.delay).toBeGreaterThan(before.delay);
    await act(() => {
      setPlayerMode("node");
    });
    expect(renders.mode).toBeGreaterThan(before.mode);
    expect(renders.state).toBeGreaterThan(before.state);
  });

  test("the session stations are drawn again only when they are others", async () => {
    await sessionRadiosCollection.stateWhenReady();
    const radio = {
      id: "rb_subscription-regression",
      name: "Regression",
      streamUrl: "https://radio.example/regression",
    };
    removeSessionRadio(radio.id);
    let renders = 0;
    function List() {
      renders += 1;
      useSessionRadios();
      return null;
    }
    render(<List />);
    const before = renders;
    await act(() => addSessionRadio(radio));
    expect(renders).toBe(before + 1);
    // Saved anew, as the newest it already was.
    await act(() => addSessionRadio({ ...radio }));
    expect(renders).toBe(before + 1);
    const record = sessionRadiosCollection.state.get(radio.id);
    if (!record) {
      throw new Error("Missing session radio");
    }
    expect(toSessionRadio(record)).toBe(toSessionRadio(record));
    await act(() => removeSessionRadio(radio.id));
    expect(renders).toBe(before + 2);
  });

  test("a session station from before the page opened leaves the list when it is removed", async () => {
    const radio = {
      id: "rb_early",
      name: "Early",
      streamUrl: "https://e.test",
    };
    addSessionRadio(radio);
    let shown: unknown[] = [];
    function List() {
      shown = useSessionRadios().map(({ id }) => id);
      return null;
    }
    render(<List />);
    expect(shown).toContain(radio.id);
    await act(() => {
      removeSessionRadio(radio.id);
    });
    expect(shown).not.toContain(radio.id);
  });

  test("lists stations in the order in which TanStack DB's own query does", async () => {
    await radiosCollection.stateWhenReady();
    const { result } = renderHook(() => ({
      all: useAllRadios(),
      enabled: useEnabledRadios(),
      query: useLiveQuery((q) =>
        q
          .from({ radio: radiosCollection })
          .orderBy(({ radio }) => radio.order, "asc")
      ),
    }));
    for (let round = 0; round < 40; round += 1) {
      const ids = [...radiosCollection.state.keys()];
      const rows = Array.from({ length: round % 13 }, (_, index) => ({
        enabled: Math.random() < 0.7,
        // Some of them tied, and ids that sort another way as words than as numbers.
        id: `${Math.floor(Math.random() * 1000)}${"aZ-_é"[index % 5]}${index}`,
        isSystem: false,
        name: `Station ${index}`,
        order: Math.floor(Math.random() * 6) - 1,
        streamUrl: `https://radio.example/${index}`,
      }));
      act(() => {
        if (ids.length > 0) {
          radiosCollection.delete(ids);
        }
        for (const row of rows) {
          radiosCollection.insert(row);
        }
      });
      const check = () => {
        const { all, enabled, query } = result.current;
        const listed = query.data.map(({ id }) => id);
        expect(listed).toHaveLength(rows.length);
        expect(all).toMatchObject({ isReady: true });
        expect(all.data.map(({ id }) => id)).toEqual(listed);
        expect(enabled.data).toEqual(all.data.filter((radio) => radio.enabled));
      };
      // Before they are stored, and after.
      check();
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      check();
    }
  });

  test("what stays the same within a selection stays the same object", async () => {
    const listeners = new Set<() => void>();
    let volume = 1;
    const useRows = createCollectionSelector({
      on: () => () => undefined,
      // Storage makes every row anew.
      get state() {
        return new Map([["deck", { effects: [{ type: "delay" }], volume }]]);
      },
      subscribeChanges: (listener) => {
        listeners.add(listener);
        return { unsubscribe: () => listeners.delete(listener) };
      },
    });
    const seen: ReturnType<typeof useRows>[] = [];
    const Deck = () => {
      seen.push(useRows((rows) => rows.get("deck")));
      return null;
    };
    const view = render(<Deck />);
    const tell = () =>
      act(() => {
        for (const listener of listeners) {
          listener();
        }
      });
    await tell();
    expect(seen).toHaveLength(1);
    volume = 0.5;
    await tell();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual({ effects: [{ type: "delay" }], volume: 0.5 });
    expect((seen[1] as { effects: unknown }).effects).toBe(
      (seen[0] as { effects: unknown }).effects
    );
    view.unmount();
  });

  test("a selector hears of the collection's status, and of nothing once it is gone", async () => {
    const heard = {
      rows: new Set<() => void>(),
      status: new Set<() => void>(),
    };
    const listen = (to: Set<() => void>, listener: () => void) => {
      to.add(listener);
      return () => to.delete(listener);
    };
    let status = "loading";
    const useRows = createCollectionSelector({
      on: (_event, listener) => listen(heard.status, listener),
      state: new Map<string, string>(),
      subscribeChanges: (listener) => ({
        unsubscribe: listen(heard.rows, listener),
      }),
    });
    const Status = () => <p>{useRows(() => status)}</p>;
    const view = render(<Status />);
    expect(heard.rows.size).toBe(1);
    status = "ready";
    await act(() => {
      for (const tell of heard.status) {
        tell();
      }
    });
    expect(view.container.textContent).toBe("ready");
    view.unmount();
    expect([heard.rows.size, heard.status.size]).toEqual([0, 0]);
  });
} else {
  test("settings and session selectors isolate subscribers", async () => {
    // Other component suites replace these hooks; exercise their real subscriptions in isolation.
    const child = Bun.spawn([process.execPath, "test", import.meta.path], {
      env: { ...process.env, AVOID_QUEST_SUBSCRIPTION_REGRESSIONS: "1" },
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
