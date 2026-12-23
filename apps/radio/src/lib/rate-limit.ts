import { AppError, captureError } from "@avoid.quest/error";
import { Effect } from "effect";

import { logRateLimitFault, logRateLimitViolation } from "@/lib/logger";
import { runtime } from "@/lib/worker-runtime";

export type RateLimitResult = {
  allowed: boolean;
};

export type RateLimitEnv = {
  "proxy-rate-limit"?: {
    limit: (options: { key: string }) => Promise<{ success: boolean }>;
  };
};

export type RateLimitSubject = { type: "ip"; value: string };

function getNonEmptyHeader(headers: Headers, name: string): string | undefined {
  const value = headers.get(name)?.trim();
  return value || undefined;
}

function getForwardedClientIP(request: Request): string | undefined {
  const forwardedFor = getNonEmptyHeader(request.headers, "x-forwarded-for");
  return forwardedFor?.split(",")[0]?.trim() || undefined;
}

export function getCloudflareClientIP(request: Request): string | undefined {
  return getNonEmptyHeader(request.headers, "cf-connecting-ip");
}

export function getClientIP(request: Request): string | undefined {
  return getCloudflareClientIP(request) || getForwardedClientIP(request);
}

export function resolveRateLimitSubject(
  request: Request
): RateLimitSubject | null {
  const cfClientIP = getCloudflareClientIP(request);
  if (cfClientIP) {
    return { type: "ip", value: cfClientIP };
  }

  return null;
}

function formatRateLimitKey(
  identifier: string,
  subject: RateLimitSubject
): string {
  return `${identifier}:${subject.type}:${subject.value}`;
}

const isDevelopment = (): boolean => process.env.NODE_ENV === "development";

/**
 * The limiter could not decide: development lets the request through, any
 * other environment fails closed. `report` sends the fault to error tracking.
 */
const undecided = (
  identifier: string,
  code: string,
  report: boolean
): Effect.Effect<RateLimitResult> => {
  const allowed = isDevelopment();
  return logRateLimitFault(identifier, code, allowed).pipe(
    Effect.andThen(
      Effect.sync(() => {
        if (report) {
          reportRateLimitFailure(code);
        }
      })
    ),
    Effect.as({ allowed })
  );
};

/**
 * Checks a request against the Cloudflare Rate Limit binding and logs the
 * outcome when it is not a plain pass. Never fails: a missing subject, env or
 * binding, or a binding error, refuses the request outside development.
 * @param env - The Cloudflare environment bindings
 * @param identifier - Unique identifier for this rate limit (e.g., 'radio-metadata')
 * @param subject - Trusted subject to rate limit against
 */
export const checkRateLimitEffect = (
  env: RateLimitEnv | undefined,
  identifier: string,
  subject: RateLimitSubject | null
): Effect.Effect<RateLimitResult> => {
  if (!subject) {
    return undecided(identifier, "RATE_LIMIT_SUBJECT_UNAVAILABLE", false);
  }
  if (!env) {
    return undecided(
      identifier,
      "RATE_LIMIT_ENV_UNAVAILABLE",
      !isDevelopment()
    );
  }
  return Effect.try({
    // A throwing binding getter can expose internal details: drop it.
    catch: () => "RATE_LIMIT_CHECK_FAILED" as const,
    try: () => env["proxy-rate-limit"],
  }).pipe(
    Effect.flatMap((rateLimit) => {
      if (!rateLimit) {
        return undecided(
          identifier,
          "RATE_LIMIT_BINDING_UNAVAILABLE",
          !isDevelopment()
        );
      }
      return Effect.tryPromise({
        // The binding's error can contain its raw IP key: drop it.
        catch: () => "RATE_LIMIT_CHECK_FAILED" as const,
        try: async (): Promise<RateLimitResult> => {
          const key = formatRateLimitKey(identifier, subject);
          const outcome = await rateLimit.limit({ key });
          return { allowed: outcome.success };
        },
      }).pipe(
        Effect.tap(({ allowed }) =>
          allowed ? Effect.void : logRateLimitViolation(identifier)
        )
      );
    }),
    Effect.catch((code) => undecided(identifier, code, true))
  );
};

/** {@link checkRateLimitEffect} on the Worker runtime and its JSON logger. */
export function checkRateLimit(
  env: RateLimitEnv | undefined,
  identifier: string,
  subject: RateLimitSubject | null
): Promise<RateLimitResult> {
  return runtime.runPromise(checkRateLimitEffect(env, identifier, subject));
}

function reportRateLimitFailure(code: string): void {
  // The binding's exception can contain its raw IP key. Report only the fault.
  captureError(
    new AppError({
      category: "infrastructure",
      code,
      safeMessage: "Rate limit check failed",
    }),
    { operation: "checkRateLimit", surface: "api-route" }
  );
}
