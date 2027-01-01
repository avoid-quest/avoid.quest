import { Effect, Logger } from "effect";

export const serverLogger = Logger.withLeveledConsole(Logger.formatJson);

export const ServerLoggerLayer = Logger.layer([serverLogger]);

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

export const logAuthFailure = (identifier: string): Effect.Effect<void> =>
  securityEvent(Effect.logWarning, "Authentication failure", {
    code: "UNAUTHORIZED",
    identifier,
    operation: "auth",
    status: 401,
  });

export const logRateLimitViolation = (
  identifier: string
): Effect.Effect<void> =>
  securityEvent(Effect.logWarning, "Rate limit exceeded", {
    code: "RATE_LIMITED",
    identifier,
    operation: "rateLimit",
    status: 429,
  });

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
