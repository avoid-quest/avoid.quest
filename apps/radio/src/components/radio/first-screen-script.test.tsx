import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { resolve } from "node:path";

import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { z } from "zod";

import { radios } from "@/lib/const";
import { LAST_ON_AIR_KEY } from "@/lib/metadata/last-on-air";
import { openingFiles } from "@/lib/opening-files";

import { FirstScreenMarkup } from "./first-screen";

type Stores = Record<
  "kept" | "local" | "onAir" | "session" | "settings",
  object | string | undefined
>;

// As the build fills it in.
const FILES = {
  dj: ["/assets/dj.js"],
  node: ["/assets/node.js"],
  single: ["/assets/single.js", "/assets/list.js"],
};
Object.assign(openingFiles, FILES);
const html = renderToStaticMarkup(<FirstScreenMarkup />);
for (const mode of ["dj", "node", "single"] as const) {
  delete openingFiles[mode];
}
const defaultNames = radios
  .toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0))
  .map(({ name }) => name);

/** TanStack DB's stored shape. */
const stored = (rows: Record<string, unknown>[]) =>
  Object.fromEntries(
    rows.map((data) => [`s:${String(data.id)}`, { data, versionKey: "v" }])
  );

/** Runs the page's script as a browser does: from its text, on its own. */
function open(
  { kept, local, onAir, session, settings }: Partial<Stores> = {},
  knowsModulepreload = true
) {
  const { window } = new JSDOM(
    `<div class="invisible" data-first-screen>${html}</div>`,
    {
      url: "https://radio.test",
    }
  );
  // jsdom knows none.
  // jsdom lays nothing out: here the list has room for seven rows, one under another.
  const getBoundingClientRect = function getBoundingClientRect(
    this: HTMLElement
  ) {
    const index = [...(this.parentElement?.children ?? [])].indexOf(this);
    return this.matches("[data-stations]")
      ? { bottom: 420 }
      : { top: index * 60 };
  };
  Object.assign(window.HTMLElement.prototype, { getBoundingClientRect });
  window.HTMLImageElement.prototype.decode = function decode(
    this: HTMLImageElement
  ) {
    return this.src.includes("broken")
      ? Promise.reject(new Error("broken"))
      : Promise.resolve();
  };
  window.DOMTokenList.prototype.supports = (token: string) =>
    token === "modulepreload" && knowsModulepreload;
  const save = (storage: Storage, key: string, value?: object | string) =>
    value !== undefined &&
    storage.setItem(
      key,
      typeof value === "string" ? value : JSON.stringify(value)
    );
  save(window.localStorage, "radio-app-radios", local);
  save(window.localStorage, "radio-app-settings", settings);
  save(window.localStorage, LAST_ON_AIR_KEY, onAir);
  save(window.sessionStorage, "radio-session-radios", session);
  save(window.sessionStorage, "radio-first-screen", kept);
  const document: Document = window.document;
  const currentScript = document.querySelector("script");
  // oxlint-disable-next-line typescript/no-implied-eval, typescript/no-unsafe-call -- The page's own script, run as the page does: not in this module's scope.
  new Function("document", "window", "Element", currentScript?.text ?? "")(
    { currentScript },
    window,
    window.Element
  );
  const buttons = () => [
    ...document.querySelectorAll<HTMLElement>("[data-stations] button"),
  ];
  return {
    buttons,
    document,
    /** Goes to another page, and says what the next one finds. */
    leave: (persisted = false): string | undefined => {
      window.dispatchEvent(
        new window.PageTransitionEvent("pagehide", { persisted })
      );
      return window.sessionStorage.getItem("radio-first-screen") ?? undefined;
    },
    /** The last of the app's files is there. */
    load: () => {
      const links = document.querySelectorAll("link");
      links.item(links.length - 1).dispatchEvent(new window.Event("load"));
    },
    names: () =>
      buttons().map((button) => button.querySelector("p")?.textContent),
    pressed: () =>
      buttons()
        .filter((button) => button.getAttribute("aria-current") === "true")
        .map((button) => button.dataset.station),
    search: () => document.querySelector("input"),
  };
}

/**
 * A page of its own, because other tests share the collections. The app lists
 * stations from damaged storage, then saves and lists more itself; each time the
 * script reads the same storage.
 */
const APP_PAGE = `
import { JSDOM } from "jsdom";
const { window } = new JSDOM("", { pretendToBeVisual: true, url: "https://radio.test" });
Object.assign(globalThis, { document: window.document, IS_REACT_ACT_ENVIRONMENT: true, localStorage: window.localStorage, sessionStorage: window.sessionStorage, window });
const wait = () => Promise.resolve();
const row = (id, name, order, more) => ({ data: { enabled: true, id, isSystem: false, name, order, streamUrl: "https://radio.test/" + id, ...more }, versionKey: "v" });
window.localStorage.setItem("radio-app-radios", JSON.stringify({
  "s:zz": row("zz", "Tied, saved first", 4), "s:Mm": row("Mm", "Tied, saved second", 4), "s:10": row("10", "Tied, saved third", 4),
  "s:off": row("off", "Hidden", 0, { enabled: false }), "s:null": null, "s:five": { data: 5, versionKey: "v" }, "s:noversion": { data: row("noversion", "No version", 1).data },
  "s:noid": row(undefined, "No id", 1), "s:elsewhere": row("own", "Filed under another key", 2), "s:own": row("own", "Its later copy", 3), "s:noname": row("noname", undefined, 5),
  "s:number": row("number", 7, 6), "s:unset": row("unset", "Neither shown nor hidden", 1, { enabled: undefined }), "s:noorder": row("noorder", "No order"),
}));
window.localStorage.setItem("radio-app-settings", JSON.stringify({ "s:other": { data: { id: "other", player: { mode: "dj" } }, versionKey: "v" }, "s:damaged": { data: { id: "app-settings", player: { mode: "node" } } }, "s:app-settings": { data: { id: "app-settings", player: { mode: "multiple", restoreStateOnLoad: true } }, versionKey: "v" } }));
const stores = () => ({ local: window.localStorage.getItem("radio-app-radios"), session: window.sessionStorage.getItem("radio-session-radios") ?? undefined, settings: window.localStorage.getItem("radio-app-settings") });
const damaged = stores();
const { radiosCollection } = await import("./src/lib/collections/radios.ts");
const { settingsCollection } = await import("./src/lib/collections/settings.ts");
const { addSessionRadio, getSessionRadios } = await import("./src/lib/collections/session-radios.ts");
const { useEnabledRadios } = await import("./src/lib/hooks/use-radios.ts");
const { act, renderHook } = await import("@testing-library/react");
const { usePlayerModeState } = await import("./src/lib/hooks/use-settings.ts");
const { result } = renderHook(() => ({ mode: usePlayerModeState().mode, radios: useEnabledRadios().data }));
const list = async (stores) => {
  await act(wait);
  const session = getSessionRadios();
  const shown = [...session, ...result.current.radios.filter(({ id }) => !session.some((radio) => radio.id === id))];
  return { mode: result.current.mode, shown: shown.map(({ id, name }) => [id, String(name ?? "")]), stores };
};
const first = await list(damaged);
radiosCollection.insert([row("last", "Last", 9).data, row("rb_1", "Saved copy", 1).data, row("moved", "Moved up", 8).data]);
radiosCollection.update("moved", (draft) => { draft.order = 2; });
radiosCollection.update("zz", (draft) => { draft.enabled = false; });
addSessionRadio({ id: "rb_1", name: "This tab, older", streamUrl: "https://radio.test/1" });
addSessionRadio({ id: "rb_2", name: "This tab, newer", streamUrl: "https://radio.test/2" });
settingsCollection.update("app-settings", (draft) => { draft.player.mode = "dj"; });
await act(wait);
console.log("RESULT" + JSON.stringify([first, await list(stores())]));
process.exit(0);
`;

/** What the app lists, and what was stored then. */
const visitsSchema = z.array(
  z.object({
    mode: z.string(),
    shown: z.array(z.array(z.string().nullable())),
    stores: z.record(z.string(), z.string()),
  })
);

test("shows damaged and saved stations as the app itself lists them", async () => {
  const page = Bun.spawn([process.execPath, "-e", APP_PAGE], {
    cwd: resolve(import.meta.dir, "../../.."),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [output, errors] = await Promise.all([
    new Response(page.stdout).text(),
    new Response(page.stderr).text(),
  ]);
  const line = output.split("\n").find((entry) => entry.startsWith("RESULT"));
  if (!line) {
    throw new Error(errors);
  }
  const visits = visitsSchema.parse(JSON.parse(line.slice("RESULT".length)));
  expect(visits).toHaveLength(2);
  for (const app of visits) {
    const { buttons, document, names } = open(app.stores);
    expect(app.shown.length).toBeGreaterThan(5);
    expect<unknown[]>(
      buttons().map((button, index) => [button.dataset.station, names()[index]])
    ).toEqual(app.shown);
    expect(
      document.querySelector<HTMLElement>("[data-mode]:not([hidden])")?.dataset
        .mode
    ).toBe(app.mode);
  }
});

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe("the first screen's script", () => {
  test("shows the default stations on a first visit", () => {
    const { document, names } = open();
    expect(names()).toEqual(defaultNames);
    expect(
      document
        .querySelector("[data-first-screen]")
        ?.classList.contains("invisible")
    ).toBe(false);
  });

  test.each([
    [undefined, FILES.single],
    ["single", FILES.single],
    ["dj", FILES.dj],
    ["node", FILES.node],
    ["multiple", FILES.node],
    ["constructor", FILES.single],
  ])("asks for what the app opens with in mode %s", async (mode, files) => {
    const { document } = open({
      settings: mode && stored([{ id: "app-settings", player: { mode } }]),
    });
    const links = () =>
      [
        ...document.querySelectorAll<HTMLLinkElement>(
          'link[rel="modulepreload"]'
        ),
      ].map((link) => link.getAttribute("href"));
    // The first paint doesn't wait for them.
    expect(links()).toEqual([]);
    await jest.advanceTimersByTimeAsync(5);
    expect(links()).toEqual(files);
  });

  test("leaves the files to the app where a browser can't ask for them ahead", async () => {
    const { document } = open({}, false);
    await jest.advanceTimersByTimeAsync(5);
    expect(document.querySelector("link")).toBeNull();
  });

  test("shows the listener's own stations, in order, without hidden ones", () => {
    const { buttons, names } = open({
      local: stored([
        { enabled: true, id: "b", name: "Second", order: 2 },
        { enabled: false, id: "c", name: "Hidden", order: 0 },
        {
          countryTitle: "France",
          enabled: true,
          id: "a",
          name: "First",
          order: 1,
          placeTitle: "Lyon",
        },
      ]),
    });
    expect(names()).toEqual(["First", "Second"]);
    expect(buttons().map((button) => button.dataset.station)).toEqual([
      "a",
      "b",
    ]);
    const [, details] = buttons()[0]?.querySelectorAll("p") ?? [];
    expect(details?.textContent).toBe("Lyon, France");
    const [, none] = buttons()[1]?.querySelectorAll("p") ?? [];
    expect(none?.hidden).toBe(true);
  });

  test("writes a name as text, never as markup", () => {
    const name = "<img src=x onerror=alert(1)>&amp;";
    const { document, names } = open({
      local: stored([{ enabled: true, id: "a", name, order: 0 }]),
    });
    expect(names()).toEqual([name]);
    expect(document.querySelector("[data-stations] img")).toBeNull();
  });

  test("puts this tab's stations first, newest on top, and each once", () => {
    const { names } = open({
      local: stored([
        { enabled: true, id: "a", name: "Saved", order: 0 },
        { enabled: true, id: "rb_1", name: "Saved copy", order: 1 },
      ]),
      session: stored([
        { addedAt: 1, id: "rb_1", name: "Older" },
        { addedAt: 2, id: "rb_2", name: "Newer" },
      ]),
    });
    expect(names()).toEqual(["Newer", "Older", "Saved"]);
  });

  test.each([
    ["broken JSON", "{nope"],
    ["null", "null"],
    ["a list", "[1, 2]"],
    ["odd rows", { a: null, b: { data: 5 }, c: { data: { name: 7 } } }],
  ])("shows the default stations for %s", (_, local) => {
    expect(open({ local }).names()).toEqual(defaultNames);
  });

  test("draws a hundred of thousands", () => {
    const rows = Array.from({ length: 5000 }, (_, order) => ({
      enabled: true,
      id: `${order}`,
      name: `Station ${order}`,
      order,
    }));
    expect(open({ local: stored(rows) }).names()).toHaveLength(100);
  });

  test.each([
    ["dj", "dj"],
    ["node", "node"],
    ["multiple", "node"],
    ["single", "single"],
    ["gone", "single"],
  ])("left in %s, shows %s", (mode, shown) => {
    const { document } = open({
      settings: stored([{ id: "app-settings", player: { mode } }]),
    });
    expect(
      [...document.querySelectorAll<HTMLElement>("[data-mode]")]
        .filter((part) => !part.hidden)
        .map((part) => part.dataset.mode)
    ).toEqual([shown]);
  });

  test("marks the station pressed last, and pressing again keeps it", () => {
    const { buttons, pressed } = open();
    buttons()[1]?.click();
    buttons()[1]?.click();
    expect(pressed()).toEqual([defaultNames[1]]);
    buttons()[2]?.querySelector("p")?.click();
    expect(pressed()).toEqual([defaultNames[2]]);
  });

  test("a page that loads again keeps what was pressed and typed, once", () => {
    const first = open();
    first.buttons()[1]?.click();
    first.search()?.setAttribute("value", "jazz");
    const again = open({ kept: first.leave() });
    expect(again.pressed()).toEqual([defaultNames[1]]);
    expect(again.search()?.value).toBe("jazz");
    // It read what was kept; its own first screen is what the next one gets.
    again.document.querySelector("[data-first-screen]")?.remove();
    expect(again.leave()).toBeUndefined();
  });

  test("keeps nothing of a page that the browser keeps itself", () => {
    const { buttons, leave } = open();
    buttons()[1]?.click();
    expect(leave(true)).toBeUndefined();
  });

  test.each(["{nope", "null", { pressed: "gone" }])(
    "presses nothing for %p",
    (kept) => {
      const { names, pressed } = open({ kept });
      expect(pressed()).toEqual([]);
      expect(names()).toEqual(defaultNames);
    }
  );
});

describe("what is on, before the app is there", () => {
  const station = (id: string) => ({
    enabled: true,
    id,
    logoUrl: `https://radio.test/${id}-logo.png`,
    name: id,
    placeTitle: "Torino",
    streamUrl: `https://radio.test/${id}`,
  });
  const now = Date.parse("2026-10-23T22:00:00Z");
  beforeEach(() => {
    jest.setSystemTime(now);
  });
  const show = (id: string, endsIn: number) => ({
    endsAt: now + endsIn,
    line: "Night · Jack",
    picture: `https://radio.test/${id}-show.jpg`,
  });
  const rows = async (onAir: object | string, ids: string[]) => {
    const page = open({ local: stored(ids.map(station)), onAir });
    await jest.advanceTimersByTimeAsync(20);
    // The app's files come first.
    expect(page.document.querySelector("[data-stations] img")).toBeNull();
    page.load();
    await jest.advanceTimersByTimeAsync(20);
    return page.buttons().map((button) => ({
      line: button.querySelectorAll("p")[1]?.textContent,
      pictures: [...button.querySelectorAll("img")].map(({ src }) =>
        src.replace("https://radio.test/", "")
      ),
    }));
  };

  test("is the show of the last visit while it lasts, else the logo", async () => {
    expect(
      await rows(
        {
          "https://radio.test/a": show("a", 60_000),
          "https://radio.test/b": show("b", -1),
        },
        ["a", "b", "c"]
      )
    ).toEqual([
      { line: "Night · Jack", pictures: ["a-show.jpg"] },
      { line: "Torino", pictures: ["b-logo.png"] },
      { line: "Torino", pictures: ["c-logo.png"] },
    ]);
  });

  test("is Radio's own square for the logo of one of its stations", async () => {
    const [own] = radios;
    const page = open({
      local: stored([{ ...station("a"), logoUrl: own?.logoUrl }]),
    });
    await jest.advanceTimersByTimeAsync(20);
    page.load();
    await jest.advanceTimersByTimeAsync(20);
    const image = page.document.querySelector<HTMLImageElement>(
      "[data-stations] img"
    );
    expect(image?.getAttribute("src")).toBe(
      `/station-logos/${own?.publicId}.png`
    );
    expect(image?.style.objectFit).toBe("cover");
  });

  test("leaves the sign where a picture is broken, and reads nothing damaged", async () => {
    const sign = { line: "Torino", pictures: [] };
    expect(await rows("{", ["broken"])).toEqual([sign]);
    expect(await rows("null", ["broken"])).toEqual([sign]);
  });

  test("gets pictures only for the rows that can be seen", async () => {
    const ids = Array.from({ length: 30 }, (_, index) => `s${index}`);
    const drawn = await rows({}, ids);
    expect(drawn.filter(({ pictures }) => pictures.length > 0)).toHaveLength(7);
  });
});
