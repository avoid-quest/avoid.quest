import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";

// biome-ignore lint/performance/noNamespaceImport: a restored spy keeps the shared reporting module real for other tests
import * as errorSdk from "@avoid.quest/error";
import { AppError } from "@avoid.quest/error";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { cleanup, render } from "@testing-library/react";
import { JSDOM } from "jsdom";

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

let captureErrorMock: ReturnType<typeof spyOn<typeof errorSdk, "captureError">>;

beforeEach(() => {
  captureErrorMock = spyOn(errorSdk, "captureError").mockImplementation(
    () => undefined
  );
});

let RootErrorView: (typeof import("./root-error-view"))["RootErrorView"];
const resetError = () => undefined;

beforeAll(async () => {
  ({ RootErrorView } = await import("./root-error-view"));
});

afterEach(() => {
  cleanup();
  captureErrorMock.mockRestore();
});

function renderError(error: Error) {
  return render(
    <RouterContextProvider
      router={createRouter({
        history: createMemoryHistory(),
        routeTree: createRootRoute(),
      })}
    >
      <RootErrorView error={error} reset={resetError} />
    </RouterContextProvider>
  );
}

describe("RootErrorView", () => {
  test("renders the safe AppError message and reports it", () => {
    const error = new AppError({
      category: "infrastructure",
      code: "ROOT_FAILURE",
      expected: false,
      safeMessage: "Readable failure",
      status: 500,
    });

    const view = renderError(error);

    expect(view.getByText("Readable failure")).toBeTruthy();
    expect(view.getByText("Go home").closest("a")?.getAttribute("href")).toBe(
      "/"
    );
    expect(captureErrorMock).toHaveBeenCalledWith(
      error,
      expect.objectContaining({
        operation: "root-error-boundary",
        surface: "ui",
      })
    );
  });

  test("falls back to the generic message for unknown errors", () => {
    const view = renderError(new Error("boom"));

    expect(
      view.getByText("An unexpected error stopped this page.")
    ).toBeTruthy();
  });
});
