import { AppError, captureError, problemResponse } from "@avoid.quest/error";

import { getSessionId } from "@/lib/auth/session";
import { logAuthFailure } from "@/lib/logger";
import {
  checkRateLimit,
  getClientIP as readClientIP,
  resolveRateLimitSubject,
} from "@/lib/rate-limit";
import type { RateLimitEnv } from "@/lib/rate-limit";
import { runtime } from "@/lib/worker-runtime";

import { getCorsHeaders } from "./cors";

export function getClientIP(request: Request): string | undefined {
  return readClientIP(request);
}

export type AuthAndRateLimitResult =
  | { sessionId: string; ip: string | undefined; shouldSetCookie: boolean }
  | Response;

export async function validateAuthAndRateLimit(
  request: Request,
  env: RateLimitEnv,
  identifier: string,
  options?: { createSessionIfMissing?: boolean; requestId?: string }
): Promise<AuthAndRateLimitResult> {
  let origin = "*";
  try {
    ({ origin } = new URL(request.url));
  } catch {}

  const ip = getClientIP(request);
  const cookieHeader = request.headers.get("cookie");
  const createSessionIfMissing = options?.createSessionIfMissing ?? true;
  const requestId = options?.requestId;

  let sessionId: string | null;
  let shouldSetCookie = false;

  try {
    if (createSessionIfMissing) {
      const { getOrCreateSessionFromRequest } =
        await import("./session-creation");
      ({ sessionId, shouldSetCookie } =
        getOrCreateSessionFromRequest(cookieHeader));
    } else {
      sessionId = getSessionId(cookieHeader);
      if (!sessionId) {
        await runtime.runPromise(logAuthFailure(identifier));
        return problemResponse(
          new AppError({
            category: "auth",
            code: "UNAUTHORIZED",
            expected: true,
            safeMessage: "Unauthorized",
            status: 401,
          }),
          {
            headers: getCorsHeaders(origin),
            requestId,
          }
        );
      }
    }

    const rateLimitSubject = resolveRateLimitSubject(request);
    const rateLimitResult = await checkRateLimit(
      env,
      identifier,
      rateLimitSubject
    );

    if (!rateLimitResult.allowed) {
      return problemResponse(
        new AppError({
          category: "rate_limit",
          code: "RATE_LIMITED",
          expected: true,
          safeMessage: "Rate limit exceeded",
          status: 429,
        }),
        {
          headers: getCorsHeaders(origin),
          requestId,
        }
      );
    }

    return { ip, sessionId, shouldSetCookie };
  } catch {
    const error = new AppError({
      category: "infrastructure",
      code: "AUTHENTICATION_FAILED",
      expected: false,
      safeMessage: "Authentication failed",
      status: 500,
    });
    captureError(error, {
      operation: "validateAuthAndRateLimit",
      requestId,
      surface: "api-route",
    });
    return problemResponse(error, {
      headers: getCorsHeaders(origin),
      requestId,
    });
  }
}
