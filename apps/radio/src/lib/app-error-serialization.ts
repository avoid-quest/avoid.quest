import {
  AppError,
  captureError,
  fromProblemError,
  shouldReportToSentry,
  toAppError,
  toProblemError,
} from "@avoid.quest/error";
import { captureException, isEnabled } from "@sentry/core";
import {
  createSerializationAdapter,
  isNotFound,
  isRedirect,
} from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";

const SERVER_FUNCTION_ERROR = {
  category: "unknown",
  code: "SERVER_FUNCTION_ERROR",
  safeMessage: "Something went wrong. Please try again.",
} as const;

/**
 * Reports a server function's failure with `captureError`, tagged with the
 * function's name, as API routes are. What it rethrows is marked reported, so
 * Sentry's middleware and the adapter below don't report it again.
 */
export const reportServerFnFailures = createMiddleware({
  type: "function",
}).server(async ({ next, serverFnMeta }) => {
  try {
    return await next();
  } catch (error) {
    // `redirect()` and `notFound()` are control flow, not failures. Any other
    // throw, Error or not, is reported and reaches the client as an AppError.
    if (isRedirect(error) || isNotFound(error)) {
      throw error;
    }
    const appError = toAppError(error, SERVER_FUNCTION_ERROR);
    const eventId = captureError(appError, {
      operation: serverFnMeta.name,
      surface: "server-fn",
    });
    if (!eventId) {
      throw appError;
    }
    const {
      category,
      code,
      context,
      expected,
      safeMessage,
      severity,
      status,
      tags,
    } = appError;
    throw new AppError({
      category,
      cause: appError,
      code,
      context,
      expected,
      reportingHandled: true,
      safeMessage,
      severity,
      status,
      tags,
    });
  }
});

// TanStack also serializes failures it catches internally, outside Sentry's
// middleware. Capture the original object so native dedupe keeps middleware
// captures to one event, and leave reporting available when no transport exists.
export const appErrorSerialization = createSerializationAdapter({
  fromSerializable: fromProblemError,
  key: "radio/AppError",
  test: (value): value is Error => value instanceof Error,
  toSerializable: (error) => {
    const appError = toAppError(error, SERVER_FUNCTION_ERROR);
    const reportingHandled =
      appError.reportingHandled ||
      (shouldReportToSentry(appError) &&
        isEnabled() &&
        !!captureException(error));
    return toProblemError(appError, reportingHandled);
  },
});
