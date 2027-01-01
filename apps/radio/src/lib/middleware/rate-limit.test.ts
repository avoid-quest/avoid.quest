import { beforeAll, describe, expect, mock, spyOn, test } from "bun:test";

// biome-ignore lint/performance/noNamespaceImport: observe the production SDK capture boundary
import * as Sentry from "@sentry/core";

import { instanceOf, recordOf } from "@/lib/test-values";

/** Captures the Worker logger's JSON lines for the duration of `run`. */
async function captureLogs<A>(
  run: () => Promise<A>
): Promise<{ result: A; lines: Record<string, unknown>[] }> {
  const raw: unknown[] = [];
  const record = (...args: unknown[]) => {
    raw.push(...args);
  };
  const spies = [
    spyOn(console, "info").mockImplementation(record),
    spyOn(console, "warn").mockImplementation(record),
    spyOn(console, "error").mockImplementation(record),
  ];
  try {
    const result = await run();
    return {
      lines: raw.map((line) => recordOf(String(line))),
      result,
    };
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
  }
}

const VALID_SESSION_ID =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

let checkRateLimit: (typeof import("../rate-limit"))["checkRateLimit"];
let getClientIP: (typeof import("./rate-limit"))["getClientIP"];
let validateAuthAndRateLimit: (typeof import("./rate-limit"))["validateAuthAndRateLimit"];

beforeAll(async () => {
  ({ getClientIP, validateAuthAndRateLimit } = await import("./rate-limit"));
  ({ checkRateLimit } = await import("../rate-limit"));
});

describe("validateAuthAndRateLimit", () => {
  test("uses the Cloudflare client IP for rate-limit keys before session cookies", async () => {
    const limitMock = mock((_options: { key: string }) =>
      Promise.resolve({
        success: true,
      })
    );
    const request = new Request("https://radio.test/api/feedback", {
      headers: {
        "cf-connecting-ip": "203.0.113.10",
        cookie: `radio_session_id=${VALID_SESSION_ID}`,
        "x-forwarded-for": "198.51.100.20",
      },
    });

    const result = await validateAuthAndRateLimit(
      request,
      { "proxy-rate-limit": { limit: limitMock } },
      "feedback",
      { createSessionIfMissing: true }
    );

    expect(result).not.toBeInstanceOf(Response);
    expect(limitMock).toHaveBeenCalledWith({
      key: "feedback:ip:203.0.113.10",
    });
  });

  test("does not use a syntactically valid session cookie when Cloudflare IP is unavailable", async () => {
    const limitMock = mock((_options: { key: string }) =>
      Promise.resolve({
        success: true,
      })
    );
    const request = new Request("https://radio.test/api/feedback", {
      headers: {
        cookie: `radio_session_id=${VALID_SESSION_ID}`,
        "x-forwarded-for": "198.51.100.20",
      },
    });

    const result = await validateAuthAndRateLimit(
      request,
      { "proxy-rate-limit": { limit: limitMock } },
      "feedback",
      { createSessionIfMissing: true }
    );

    expect(result).toBeInstanceOf(Response);
    expect(instanceOf(Response, result).status).toBe(429);
    expect(limitMock).not.toHaveBeenCalled();
  });

  test("fails closed when no trusted IP can key the limit", async () => {
    const limitMock = mock((_options: { key: string }) =>
      Promise.resolve({
        success: true,
      })
    );
    const request = new Request("https://radio.test/api/feedback", {
      headers: {
        cookie: "radio_session_id=client-controlled",
      },
    });

    const result = await validateAuthAndRateLimit(
      request,
      { "proxy-rate-limit": { limit: limitMock } },
      "feedback",
      { createSessionIfMissing: true }
    );

    expect(result).toBeInstanceOf(Response);
    expect(instanceOf(Response, result).status).toBe(429);
    expect(limitMock).not.toHaveBeenCalled();
  });

  test("fails closed when cookies are omitted and Cloudflare IP is unavailable", async () => {
    const limitMock = mock((_options: { key: string }) =>
      Promise.resolve({
        success: true,
      })
    );
    const request = new Request("https://radio.test/api/feedback");

    const result = await validateAuthAndRateLimit(
      request,
      { "proxy-rate-limit": { limit: limitMock } },
      "feedback",
      { createSessionIfMissing: true }
    );

    expect(result).toBeInstanceOf(Response);
    expect(instanceOf(Response, result).status).toBe(429);
    expect(limitMock).not.toHaveBeenCalled();
  });

  test("logs auth failures and refusals as structured JSON without visitor IPs or sessions", async () => {
    const request = new Request("https://radio.test/api/feedback", {
      headers: {
        "cf-connecting-ip": "203.0.113.10",
        cookie: `radio_session_id=${VALID_SESSION_ID}`,
      },
    });
    const env = {
      "proxy-rate-limit": {
        limit: mock(() => Promise.resolve({ success: false })),
      },
    };
    const { lines, result } = await captureLogs(async () => [
      await validateAuthAndRateLimit(
        new Request("https://radio.test/api/feedback", {
          headers: { "cf-connecting-ip": "203.0.113.10" },
        }),
        env,
        "feedback",
        { createSessionIfMissing: false }
      ),
      await validateAuthAndRateLimit(request, env, "feedback"),
    ]);

    expect(
      result.map((response) => instanceOf(Response, response).status)
    ).toEqual([401, 429]);
    expect(lines).toMatchObject([
      {
        annotations: {
          code: "UNAUTHORIZED",
          identifier: "feedback",
          operation: "auth",
          status: 401,
          surface: "security",
        },
        level: "WARN",
        message: "Authentication failure",
      },
      {
        annotations: {
          code: "RATE_LIMITED",
          identifier: "feedback",
          operation: "rateLimit",
          status: 429,
          surface: "security",
        },
        level: "WARN",
        message: "Rate limit exceeded",
      },
    ]);
    const output = JSON.stringify(lines);
    expect(output).not.toContain("203.0.113.10");
    expect(output).not.toContain(VALID_SESSION_ID);
  });

  test("passes without logging when the binding allows the request", async () => {
    const { lines, result } = await captureLogs(() =>
      checkRateLimit(
        {
          "proxy-rate-limit": {
            limit: mock(() => Promise.resolve({ success: true })),
          },
        },
        "feedback",
        { type: "ip", value: "203.0.113.10" }
      )
    );
    expect(result).toEqual({ allowed: true });
    expect(lines).toEqual([]);
  });

  test("fails closed and logs the fault when the binding is missing", async () => {
    const enabled = spyOn(Sentry, "isEnabled").mockReturnValue(true);
    const capture = spyOn(Sentry, "captureException").mockReturnValue(
      "event-id"
    );
    try {
      const { lines, result } = await captureLogs(() =>
        checkRateLimit({}, "feedback", { type: "ip", value: "203.0.113.10" })
      );
      expect(result).toEqual({ allowed: false });
      expect(lines).toMatchObject([
        {
          annotations: {
            code: "RATE_LIMIT_BINDING_UNAVAILABLE",
            identifier: "feedback",
            operation: "rateLimit",
          },
          level: "ERROR",
        },
      ]);
      expect(capture.mock.calls[0]?.[0]).toMatchObject({
        code: "RATE_LIMIT_BINDING_UNAVAILABLE",
      });
    } finally {
      capture.mockRestore();
      enabled.mockRestore();
    }
  });

  test("fails closed and logs a sanitized fault when reading the binding getter throws", async () => {
    const enabled = spyOn(Sentry, "isEnabled").mockReturnValue(true);
    const capture = spyOn(Sentry, "captureException").mockReturnValue(
      "event-id"
    );
    const envWithThrowingGetter = Object.defineProperty(
      {},
      "proxy-rate-limit",
      {
        enumerable: true,
        get() {
          throw new Error("raw binding secret 203.0.113.10");
        },
      }
    );
    try {
      const { lines, result } = await captureLogs(() =>
        checkRateLimit(envWithThrowingGetter, "feedback", {
          type: "ip",
          value: "203.0.113.10",
        })
      );
      expect(result).toEqual({ allowed: false });
      expect(lines).toMatchObject([
        {
          annotations: {
            code: "RATE_LIMIT_CHECK_FAILED",
            identifier: "feedback",
            operation: "rateLimit",
          },
          level: "ERROR",
        },
      ]);
      expect(JSON.stringify(lines)).not.toContain("203.0.113.10");
      expect(capture.mock.calls[0]?.[0]).toMatchObject({
        code: "RATE_LIMIT_CHECK_FAILED",
      });
    } finally {
      capture.mockRestore();
      enabled.mockRestore();
    }
  });

  test("allows an undecided request in development only", async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "development";
    try {
      const { lines, result } = await captureLogs(() =>
        checkRateLimit(undefined, "feedback", null)
      );
      expect(result).toEqual({ allowed: true });
      expect(lines).toMatchObject([
        {
          annotations: { code: "RATE_LIMIT_SUBJECT_UNAVAILABLE" },
          level: "WARN",
        },
      ]);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  test("does not persist an IP embedded in a rate-limit binding error", async () => {
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    const enabled = spyOn(Sentry, "isEnabled").mockReturnValue(true);
    const capture = spyOn(Sentry, "captureException").mockReturnValue(
      "event-id"
    );
    try {
      const result = await checkRateLimit(
        {
          "proxy-rate-limit": {
            limit: mock(() => {
              throw new Error("Failed key feedback:ip:203.0.113.10");
            }),
          },
        },
        "feedback",
        { type: "ip", value: "203.0.113.10" }
      );
      expect(result.allowed).toBe(false);
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
        annotations: { code: "RATE_LIMIT_CHECK_FAILED" },
        level: "ERROR",
      });
      expect(JSON.stringify(log.mock.calls)).not.toContain("203.0.113.10");
      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture.mock.calls[0]?.[0]).toMatchObject({
        category: "infrastructure",
        code: "RATE_LIMIT_CHECK_FAILED",
      });
      expect(JSON.stringify(capture.mock.calls)).not.toContain("203.0.113.10");
    } finally {
      log.mockRestore();
      capture.mockRestore();
      enabled.mockRestore();
    }
  });
});

describe("getClientIP", () => {
  test("prefers Cloudflare client IP before x-forwarded-for", () => {
    const request = new Request("https://radio.test/api/feedback", {
      headers: {
        "cf-connecting-ip": "203.0.113.10",
        "x-forwarded-for": "198.51.100.20, 198.51.100.21",
      },
    });

    expect(getClientIP(request)).toBe("203.0.113.10");
  });
});
