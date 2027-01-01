import {
  afterEach,
  beforeEach,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";

// biome-ignore lint/performance/noNamespaceImport: exercise the installed SDK
import * as Sentry from "@sentry/react";

import type * as InPage from "./in-page";

const config = {
  dsn: "http://key@localhost/42",
  environment: "test",
  release: "radio@test",
  tunnel: "http://localhost/tunnel",
};
const page = new EventTarget();
const heard: unknown[] = [];
let isThere = true;
const captureException: typeof Sentry.captureException = (error, hint) => {
  heard.push([error, hint && "mechanism" in hint && hint.mechanism?.type]);
  return "id";
};
const startSentry = mock(() => ({
  captureException,
  isEnabled: () => true,
  withScope: Sentry.withScope,
}));
const load = () => {
  if (!isThere) {
    return Promise.reject(
      new TypeError("Failed to fetch dynamically imported module")
    );
  }
  return Promise.resolve({ startSentry });
};

const known = Reflect.getOwnPropertyDescriptor(globalThis, "window");
let sentry: typeof InPage;
const isInPage = (opened: unknown): opened is typeof InPage =>
  typeof opened === "object" && opened !== null && "keepErrors" in opened;

beforeEach(async () => {
  jest.useFakeTimers();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: page,
  });
  heard.length = 0;
  isThere = true;
  startSentry.mockClear();
  // A page of its own.
  const opened: unknown = await import(`./in-page?${crypto.randomUUID()}`);
  if (!isInPage(opened)) {
    throw new TypeError("It isn't that module");
  }
  sentry = opened;
});
afterEach(() => {
  jest.useRealTimers();
  if (known) {
    Object.defineProperty(globalThis, "window", known);
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
});

const throwInPage = (error: unknown) =>
  page.dispatchEvent(Object.assign(new Event("error"), { error }));
const rejectInPage = (reason: unknown) =>
  page.dispatchEvent(
    Object.assign(new Event("unhandledrejection"), { reason })
  );
const settle = () => jest.advanceTimersByTimeAsync(5);
const ONERROR = "auto.browser.global_handlers.onerror";

test("what goes wrong before Sentry is there brings it, and is handed over once, in order", async () => {
  sentry.keepErrors(config, load);
  expect(startSentry).not.toHaveBeenCalled();
  expect(sentry.isEnabled()).toBe(true);
  throwInPage("one");
  sentry.withScope(() => sentry.captureException("two"));
  rejectInPage("three");
  await settle();
  const before = [
    ["one", ONERROR],
    ["two", undefined],
    ["three", "auto.browser.global_handlers.onunhandledrejection"],
  ];
  expect(heard).toEqual(before);
  // Sentry hears the next one by itself, and gets what the app reports at once.
  throwInPage("four");
  sentry.withScope(() => sentry.captureException("five"));
  await sentry.loadSentry();
  expect(heard).toEqual([...before, ["five", undefined]]);
  expect(startSentry).toHaveBeenCalledTimes(1);
});

test("a load that fails is tried again, and nothing is lost", async () => {
  isThere = false;
  sentry.keepErrors(config, load);
  await expect(sentry.loadSentry()).rejects.toThrow("Failed to fetch");
  throwInPage("one");
  await settle();
  expect(heard).toEqual([]);
  isThere = true;
  await sentry.loadSentry();
  expect(heard).toEqual([["one", ONERROR]]);
});

test("an error in a loop doesn't fill the memory", async () => {
  isThere = false;
  sentry.keepErrors(config, load);
  for (let index = 0; index < 200; index += 1) {
    throwInPage(index);
  }
  await settle();
  isThere = true;
  await sentry.loadSentry();
  expect(heard).toHaveLength(50);
});

test("without an address nothing is kept, nor Sentry loaded", async () => {
  sentry.keepErrors({ ...config, dsn: "" }, load);
  throwInPage("one");
  await sentry.loadSentry();
  await settle();
  expect(sentry.isEnabled()).toBe(false);
  expect(startSentry).not.toHaveBeenCalled();
});

test("the real SDK sends an early error as it sends one that it hears itself", async () => {
  // The SDK sends by timers of its own, and says when it is done.
  jest.useRealTimers();
  const sent: string[] = [];
  const answer = (_url: unknown, init?: RequestInit) => {
    if (typeof init?.body === "string") {
      sent.push(init.body);
    }
    return Promise.resolve(new Response(null, { status: 200 }));
  };
  const fetched = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: () => undefined })
  );
  try {
    sentry.keepErrors(config);
    throwInPage(new Error("Early failure"));
    await sentry.loadSentry();
    await Sentry.flush(2000);
    const event = sent
      .flatMap((envelope) => envelope.split("\n"))
      .map((line): unknown => JSON.parse(line))
      .find((item) => item instanceof Object && "exception" in item);
    expect(event).toMatchObject({
      exception: {
        values: [
          {
            mechanism: { handled: false, type: ONERROR },
            type: "Error",
            value: "Early failure",
          },
        ],
      },
      release: "radio@test",
    });
  } finally {
    await Sentry.close();
    Sentry.getCurrentScope().setClient(undefined);
    fetched.mockRestore();
  }
});
