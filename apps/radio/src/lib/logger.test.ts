import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";

import { Effect } from "effect";

import { instanceOf, recordOf } from "@/lib/test-values";

import {
  logAuthFailure,
  logRateLimitFault,
  logRateLimitViolation,
  ServerLoggerLayer,
} from "./logger";

let info: ReturnType<typeof spyOn<Console, "info">>;
let warn: ReturnType<typeof spyOn<Console, "warn">>;
let error: ReturnType<typeof spyOn<Console, "error">>;

beforeAll(() => {
  info = spyOn(console, "info").mockImplementation(() => undefined);
  warn = spyOn(console, "warn").mockImplementation(() => undefined);
  error = spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  info.mockClear();
  warn.mockClear();
  error.mockClear();
});

afterAll(() => {
  info.mockRestore();
  warn.mockRestore();
  error.mockRestore();
});

const run = (effect: Effect.Effect<void>) =>
  Effect.runSync(effect.pipe(Effect.provide(ServerLoggerLayer)));

const lineOf = (spy: typeof info) =>
  recordOf(String(spy.mock.calls.at(-1)?.[0]));

describe("server logger", () => {
  test("writes one JSON line per event with its annotations", () => {
    run(
      Effect.logInfo("Lookup done").pipe(
        Effect.annotateLogs({ operation: "recognize.POST", status: 200 })
      )
    );
    expect(info.mock.calls).toHaveLength(1);
    expect(lineOf(info)).toMatchObject({
      annotations: { operation: "recognize.POST", status: 200 },
      level: "INFO",
      message: "Lookup done",
    });
  });

  test("routes warnings and errors to their console levels", () => {
    run(logRateLimitViolation("feedback"));
    run(logRateLimitFault("feedback", "RATE_LIMIT_CHECK_FAILED", false));
    run(logRateLimitFault("feedback", "RATE_LIMIT_CHECK_FAILED", true));
    expect(info.mock.calls).toHaveLength(0);
    expect(warn.mock.calls).toHaveLength(2);
    expect(error.mock.calls).toHaveLength(1);
    expect(lineOf(error)).toMatchObject({
      annotations: {
        code: "RATE_LIMIT_CHECK_FAILED",
        identifier: "feedback",
        operation: "rateLimit",
        surface: "security",
      },
      level: "ERROR",
    });
  });

  test("security events carry only the route and outcome", () => {
    run(logAuthFailure("feedback"));
    expect(
      Object.keys(instanceOf(Object, lineOf(warn).annotations)).toSorted()
    ).toEqual(["code", "identifier", "operation", "status", "surface"]);
  });
});
