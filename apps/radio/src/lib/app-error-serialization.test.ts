import { expect, test } from "bun:test";

import {
  AppError,
  captureError,
  fromProblemError,
  makeSentryOptions,
  toProblemError,
} from "@avoid.quest/error";
import { CloudflareClient } from "@sentry/cloudflare";
// biome-ignore lint/performance/noNamespaceImport: exercise the installed SDK with a local transport
import * as Sentry from "@sentry/core";
import { nodeStackLineParser } from "@sentry/core/server";
import { sentryGlobalFunctionMiddleware } from "@sentry/tanstackstart-react";
import { notFound, redirect } from "@tanstack/react-router";

import {
  appErrorSerialization,
  reportServerFnFailures,
} from "./app-error-serialization";

// `loadPlatformItem`'s handler throws `thrown`. It passes through the
// function middleware in `start.ts` order; this is what reaches TanStack.
async function throwFromServerFn(thrown: unknown): Promise<unknown> {
  const call = {
    context: undefined,
    data: undefined,
    method: "POST" as const,
    serverFnMeta: {
      filename: "src/utils/platform.functions.ts",
      id: "load-platform-item",
      name: "loadPlatformItem",
    },
    signal: new AbortController().signal,
  };
  return await sentryGlobalFunctionMiddleware.options
    .server?.({
      ...call,
      next: () =>
        reportServerFnFailures.options.server?.({
          ...call,
          next: () => Promise.reject(thrown),
        }),
    })
    .then(
      () => "the server function succeeded",
      (error: unknown) => error
    );
}

// Sentry with a local transport that collects every event into `events`.
function startSentry(events: Sentry.Event[]): void {
  const client = new CloudflareClient({
    ...makeSentryOptions({
      dsn: "http://key@localhost/42",
      environment: "test",
      release: "radio@test",
    }),
    integrations: [],
    stackParser: Sentry.createStackParser(nodeStackLineParser()),
    transport: () => ({
      flush: () => Promise.resolve(true),
      send: (envelope) => {
        for (const [header, event] of envelope[1]) {
          if (header.type === "event") {
            events.push(event as Sentry.Event);
          }
        }
        return Promise.resolve({ statusCode: 200 });
      },
    }),
  });
  Sentry.setCurrentClient(client);
  client.init();
}

async function stopSentry(): Promise<void> {
  await Sentry.close();
  Sentry.getCurrentScope().setClient(undefined);
  Sentry.getIsolationScope().setClient(undefined);
}

test("serialization retains actual reporting ownership and safely reports framework-caught failures", async () => {
  const events: Sentry.Event[] = [];
  const failure = new AppError({
    category: "dependency",
    code: "PROVIDER_DOWN",
    safeMessage: "Could not resolve track",
  });
  // `loadPlatformItem`'s handler throws `failure`, then TanStack serializes it.
  const failServerFn = async () => {
    const thrown = await throwFromServerFn(failure);
    if (!(thrown instanceof Error)) {
      throw new Error(`Expected an Error, got ${String(thrown)}`);
    }
    return appErrorSerialization.toSerializable(thrown);
  };
  try {
    Sentry.getCurrentScope().setClient(undefined);
    expect(toProblemError(failure).reportingHandled).toBe(false);
    expect(
      fromProblemError({
        code: "OLD_FAILURE",
        message: "Failure",
        requestId: "",
        status: 500,
      }).reportingHandled
    ).toBe(false);
    const disconnected = await failServerFn();
    expect(disconnected.reportingHandled).toBe(false);
    const rawError = new Error("private upstream response");
    const disconnectedPayload = appErrorSerialization.toSerializable(rawError);
    expect(disconnectedPayload.reportingHandled).toBe(false);
    expect(disconnectedPayload.message).toBe(
      "Something went wrong. Please try again."
    );

    startSentry(events);
    captureError(fromProblemError(disconnected), {
      operation: "client.fallback",
      surface: "ui",
    });
    const owned = await failServerFn();
    expect(owned.reportingHandled).toBe(true);
    captureError(fromProblemError(owned), {
      operation: "client.owned",
      surface: "ui",
    });

    Sentry.captureException(rawError);
    expect(
      appErrorSerialization.toSerializable(rawError).reportingHandled
    ).toBe(true);
    const parsingError = new SyntaxError("synthetic malformed JSON");
    const parsingPayload = appErrorSerialization.toSerializable(parsingError);
    expect(parsingPayload.reportingHandled).toBe(true);
    captureError(appErrorSerialization.fromSerializable(parsingPayload), {
      operation: "client.framework",
      surface: "ui",
    });
    const serializationError = new Error(
      "synthetic response serialization failure"
    );
    expect(
      appErrorSerialization.toSerializable(serializationError).reportingHandled
    ).toBe(true);
    await Sentry.flush(2000);
    expect(events).toHaveLength(5);
    expect(
      events.filter((event) => event.tags?.operation === "client.owned")
    ).toHaveLength(0);
    // Reported once, by the server, with the tags `captureError` gives API routes.
    expect(
      events.filter((event) => event.tags?.operation === "loadPlatformItem")
    ).toMatchObject([
      {
        tags: {
          error_category: "dependency",
          error_code: "PROVIDER_DOWN",
          surface: "server-fn",
        },
      },
    ]);
    expect(
      events.filter((event) =>
        event.exception?.values?.some(
          (value) => value.value === rawError.message
        )
      )
    ).toHaveLength(1);
    expect(
      events.filter((event) =>
        event.exception?.values?.some(
          (value) => value.value === parsingError.message
        )
      )
    ).toHaveLength(1);
    expect(
      events.filter((event) =>
        event.exception?.values?.some(
          (value) => value.value === serializationError.message
        )
      )
    ).toHaveLength(1);
  } finally {
    await stopSentry();
  }
});

test("a server function's non-Error throw is reported and answered as an AppError, and redirect and notFound pass through", async () => {
  const events: Sentry.Event[] = [];
  try {
    startSentry(events);
    const thrown = await throwFromServerFn({
      message: "private upstream response",
    });
    if (!(thrown instanceof AppError)) {
      throw new Error(`Expected an AppError, got ${String(thrown)}`);
    }
    // TanStack hands it to the adapter, so the client gets the safe message.
    expect(appErrorSerialization.toSerializable(thrown)).toMatchObject({
      code: "SERVER_FUNCTION_ERROR",
      message: "Something went wrong. Please try again.",
      reportingHandled: true,
    });

    const redirected = redirect({ to: "/" });
    expect(await throwFromServerFn(redirected)).toBe(redirected);
    const missing = notFound();
    expect(await throwFromServerFn(missing)).toBe(missing);

    await Sentry.flush(2000);
    // Reported once, by captureError, as main's runServerFn reported it.
    expect(
      events.filter((event) => event.tags?.operation === "loadPlatformItem")
    ).toMatchObject([
      {
        exception: { values: [{ type: "NonErrorRejection" }] },
        tags: {
          error_category: "unknown",
          error_code: "SERVER_FUNCTION_ERROR",
          surface: "server-fn",
        },
      },
    ]);
  } finally {
    await stopSentry();
  }
});
