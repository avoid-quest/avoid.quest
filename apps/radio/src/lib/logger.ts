import { Effect, Logger } from "effect";

/**
 * The Worker's logger: one JSON line per event, written at the console level
 * that matches its severity, with the event's annotations alongside.
 */
export const serverLogger = Logger.withLeveledConsole(Logger.formatJson);

/** Replaces Effect's default loggers with {@link serverLogger}. */
export const ServerLoggerLayer = Logger.layer([serverLogger]);

/**
 * What a security event may carry. Keep it to route and outcome fields: never
 * a visitor IP, a session ID, a rate-limit key or a binding's raw error.
 */
type SecurityAnnotations = {
  readonly identifier: string;
  readonly operation: string;
  readonly code?: string;
  readonly status?: number;
};

const securityEvent = (
  log: (message: string) => Effect.Effect<void>,
  message: string,
  annotations: SecurityAnnotations
): Effect.Effect<void> =>
  log(message).pipe(
    Effect.annotateLogs({ surface: "security", ...annotations })
  );

/** A request without a valid session where one is required. */
export const logAuthFailure = (identifier: string): Effect.Effect<void> =>
  securityEvent(Effect.logWarning, "Authentication failure", {
    code: "UNAUTHORIZED",
    identifier,
    operation: "auth",
    status: 401,
  });

/** A request the rate limiter turned away. */
export const logRateLimitViolation = (
  identifier: string
): Effect.Effect<void> =>
  securityEvent(Effect.logWarning, "Rate limit exceeded", {
    code: "RATE_LIMITED",
    identifier,
    operation: "rateLimit",
    status: 429,
  });

/**
 * The rate limiter could not decide. `allowed` says whether the request went
 * through anyway (development only) or was refused (fail closed).
 */
export const logRateLimitFault = (
  identifier: string,
  code: string,
  allowed: boolean
): Effect.Effect<void> =>
  securityEvent(
    allowed ? Effect.logWarning : Effect.logError,
    allowed
      ? "Rate limit unavailable, allowing request in development"
      : "Rate limit unavailable, refusing request",
    { code, identifier, operation: "rateLimit" }
  );
