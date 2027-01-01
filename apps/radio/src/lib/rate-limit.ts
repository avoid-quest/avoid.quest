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

function reportRateLimitFailure(code: string): void {
  captureError(
    new AppError({
      category: "infrastructure",
      code,
      safeMessage: "Rate limit check failed",
    }),
    { operation: "checkRateLimit", surface: "api-route" }
  );
}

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

export function checkRateLimit(
  env: RateLimitEnv | undefined,
  identifier: string,
  subject: RateLimitSubject | null
): Promise<RateLimitResult> {
  return runtime.runPromise(checkRateLimitEffect(env, identifier, subject));
}
