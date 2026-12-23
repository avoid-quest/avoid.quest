import {
  AppError,
  captureError,
  createRequestId,
  problemResponse,
} from "@avoid.quest/error";
import type { AudioRecognizeError } from "@avoid.quest/media";
import { lookupShazam } from "@avoid.quest/media/recognize";
import type {
  RecognizedSong,
  ShazamLookupOptions,
  ShazamLookupSignature,
} from "@avoid.quest/media/recognize";
import { Effect, Exit, Result, Schema } from "effect";

import { getCorsHeaders } from "@/lib/middleware/cors";
import { createProxyRequestPolicy } from "@/lib/proxy/request-policy";
import type { RateLimitEnv } from "@/lib/rate-limit";
import { runtime } from "@/lib/worker-runtime";

export const RECOGNIZE_MAX_BODY_BYTES = 32 * 1024;
export const RECOGNIZE_MAX_URI_LENGTH = 24 * 1024;
export const RECOGNIZE_MIN_SAMPLE_MS = 1000;
export const RECOGNIZE_MAX_SAMPLE_MS = 15_000;
export const RECOGNIZE_BODY_TIMEOUT_MS = 5000;
const LOOKUP_TIMEOUT_MS = 12_000;
/** Matches the `recognize-rate-limit` binding's 60 s period. */
const RETRY_AFTER_SECONDS = "60";

const SIGNATURE_URI_PREFIX = "data:audio/vnd.shazam.sig;base64,";
// Non-empty base64 alphabet after the prefix; `isCanonicalBase64` does the rest.
const SIGNATURE_URI_RE =
  /^data:audio\/vnd\.shazam\.sig;base64,[A-Za-z0-9+/]+={0,2}$/u;

/** Rejects bad padding and nonzero trailing bits (e.g. `QUJDAZ==`). */
function isCanonicalBase64(payload: string): boolean {
  try {
    return payload.length > 0 && btoa(atob(payload)) === payload;
  } catch {
    return false;
  }
}

const RecognizeRequestSchema = Schema.Struct({
  sampleMs: Schema.Finite.check(
    Schema.isBetween({
      maximum: RECOGNIZE_MAX_SAMPLE_MS,
      minimum: RECOGNIZE_MIN_SAMPLE_MS,
    })
  ),
  uri: Schema.String.check(
    Schema.isMaxLength(RECOGNIZE_MAX_URI_LENGTH),
    Schema.isPattern(SIGNATURE_URI_RE),
    Schema.makeFilter((uri: string) =>
      isCanonicalBase64(uri.slice(SIGNATURE_URI_PREFIX.length))
    )
  ),
});
const decodeRecognizeRequest = Schema.decodeUnknownResult(
  RecognizeRequestSchema,
  { onExcessProperty: "error" }
);

export type RecognizeResponse = {
  readonly ok: true;
  readonly match: RecognizedSong | null;
};

type Lookup = (
  signature: ShazamLookupSignature,
  options: ShazamLookupOptions
) => Effect.Effect<RecognizedSong | null, AudioRecognizeError>;

/** Its own limiter: every question goes on to Shazam under the Worker's name. */
export type RecognizeEnv = {
  readonly "recognize-rate-limit"?: RateLimitEnv["proxy-rate-limit"];
};

export type RecognizeDependencies = {
  readonly lookup: Lookup;
  /** Deadline for reading the request body; defaults to 5 s. */
  readonly bodyTimeoutMs?: number;
};

const defaultDependencies: RecognizeDependencies = {
  lookup: (signature, options) =>
    lookupShazam(signature, {
      ...options,
      // Workers refuse the "error" that this version asks with; a redirect is no answer either way.
      fetch: (url, init) => fetch(url, { ...init, redirect: "manual" }),
    }),
};

function requestOrigin(request: Request): string {
  try {
    return new URL(request.url).origin;
  } catch {
    return "*";
  }
}

function reject(
  request: Request,
  init: {
    code: string;
    status: number;
    safeMessage: string;
    category?: AppError["category"];
  },
  extraHeaders: Record<string, string> = {}
): Response {
  return problemResponse(
    new AppError({
      category: init.category ?? "validation",
      code: init.code,
      expected: true,
      safeMessage: init.safeMessage,
      status: init.status,
    }),
    {
      headers: { ...getCorsHeaders(requestOrigin(request)), ...extraHeaders },
      requestId: createRequestId(request),
    }
  );
}

const tooLarge = (request: Request) =>
  reject(request, {
    code: "RECOGNIZE_BODY_TOO_LARGE",
    safeMessage: "Request body is too large",
    status: 413,
  });

const badRequest = (request: Request) =>
  reject(request, {
    code: "RECOGNIZE_INVALID_REQUEST",
    safeMessage: "Invalid song recognition request",
    status: 400,
  });

const aborted = (request: Request) =>
  reject(request, {
    category: "cancellation",
    code: "RECOGNIZE_ABORTED",
    safeMessage: "Request cancelled",
    status: 499,
  });

/**
 * Browsers send `Origin` on every POST, so a missing or foreign one fails
 * closed; `Sec-Fetch-Site`, when sent, must also say same-origin.
 */
function isSameOrigin(request: Request): boolean {
  let expected: string;
  try {
    expected = new URL(request.url).origin;
  } catch {
    return false;
  }
  if (request.headers.get("origin") !== expected) {
    return false;
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  return fetchSite === null || fetchSite.trim().toLowerCase() === "same-origin";
}

function isJsonContentType(request: Request): boolean {
  const mediaType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  return mediaType === "application/json";
}

type BodyRead =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "too_large" | "aborted" | "timeout" | "invalid" };

/**
 * Reads at most `maxBytes` before `timeoutMs`, stopping early when the client
 * disconnects. A stalled or abandoned body is cancelled, never left pending.
 */
async function readBoundedText(
  request: Request,
  maxBytes: number,
  timeoutMs: number
): Promise<BodyRead> {
  if (request.signal.aborted) {
    return { kind: "aborted" };
  }
  if (!request.body) {
    return { kind: "text", text: "" };
  }
  const reader = request.body.getReader();
  let stop: (kind: "aborted" | "timeout") => void = () => undefined;
  const stopped = new Promise<"aborted" | "timeout">((resolve) => {
    stop = resolve;
  });
  const onAbort = () => stop("aborted");
  request.signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => stop("timeout"), timeoutMs);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), stopped]);
      if (typeof next === "string") {
        void reader.cancel().catch(() => undefined);
        return { kind: next };
      }
      if (next.done) {
        break;
      }
      size += next.value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return { kind: "too_large" };
      }
      chunks.push(next.value);
    }
  } catch {
    return { kind: request.signal.aborted ? "aborted" : "invalid" };
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return {
      kind: "text",
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    };
  } catch {
    return { kind: "invalid" };
  }
}

/** Every response is per-request; 429s also say when to retry. */
function finalizeResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  if (response.status === 429 && !headers.has("retry-after")) {
    headers.set("Retry-After", RETRY_AFTER_SECONDS);
  }
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

function lookupFailure(
  request: Request,
  code: AudioRecognizeError["code"],
  retryable: boolean
): Response {
  switch (code) {
    case "INVALID_SIGNATURE": {
      return badRequest(request);
    }
    case "TIMEOUT": {
      return reject(request, {
        category: "dependency",
        code: "RECOGNIZE_TIMEOUT",
        safeMessage: "Song recognition took too long",
        status: 504,
      });
    }
    case "RATE_LIMITED": {
      return reject(
        request,
        {
          category: "rate_limit",
          code: "RECOGNIZE_UPSTREAM_RATE_LIMITED",
          safeMessage: "Song recognition is busy",
          status: 429,
        },
        { "Retry-After": RETRY_AFTER_SECONDS }
      );
    }
    default: {
      if (!retryable) {
        // A non-retryable provider failure means the upstream response no
        // longer parses. Report only the fault, never the upstream payload.
        captureError(
          new AppError({
            category: "dependency",
            code: "RECOGNIZE_PROVIDER_ERROR",
            expected: false,
            safeMessage: "Song recognition provider failed",
          }),
          { operation: "recognize.POST", surface: "api-route" }
        );
      }
      return reject(request, {
        category: "dependency",
        code: "RECOGNIZE_PROVIDER_ERROR",
        safeMessage: "Song recognition is unavailable",
        status: 502,
      });
    }
  }
}

async function recognize(
  request: Request,
  dependencies: RecognizeDependencies
): Promise<Response> {
  const body = await readBoundedText(
    request,
    RECOGNIZE_MAX_BODY_BYTES,
    dependencies.bodyTimeoutMs ?? RECOGNIZE_BODY_TIMEOUT_MS
  );
  switch (body.kind) {
    case "too_large": {
      return tooLarge(request);
    }
    case "aborted": {
      return aborted(request);
    }
    case "timeout": {
      return reject(request, {
        code: "RECOGNIZE_BODY_TIMEOUT",
        safeMessage: "Request body took too long",
        status: 408,
      });
    }
    case "invalid": {
      return badRequest(request);
    }
    default: {
      break;
    }
  }
  let json: unknown;
  try {
    json = JSON.parse(body.text);
  } catch {
    return badRequest(request);
  }
  const decoded = decodeRecognizeRequest(json);
  if (Result.isFailure(decoded)) {
    return badRequest(request);
  }

  const exit = await runtime.runPromiseExit(
    dependencies
      .lookup(decoded.success, { timeoutMs: LOOKUP_TIMEOUT_MS })
      .pipe(Effect.annotateLogs({ operation: "recognize.POST" })),
    { signal: request.signal }
  );
  if (Exit.isSuccess(exit)) {
    const payload: RecognizeResponse = { match: exit.value, ok: true };
    return Response.json(payload, {
      headers: getCorsHeaders(requestOrigin(request)),
    });
  }
  const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail");
  if (failure?._tag === "Fail") {
    return lookupFailure(request, failure.error.code, failure.error.retryable);
  }
  if (request.signal.aborted) {
    return aborted(request);
  }
  // A defect: let runApiRoute report it behind a generic 500.
  throw new AppError({
    category: "infrastructure",
    code: "RECOGNIZE_INTERNAL_ERROR",
    expected: false,
    safeMessage: "Internal server error",
    status: 500,
  });
}

/**
 * `POST /api/recognize`: looks a client-made Shazam signature up. Raw audio
 * never reaches the Worker; only the signature data URI and its duration do.
 */
export async function handleRecognizeRequest(
  request: Request,
  env: RecognizeEnv,
  dependencies: RecognizeDependencies = defaultDependencies
): Promise<Response> {
  return finalizeResponse(await handle(request, env, dependencies));
}

async function handle(
  request: Request,
  env: RecognizeEnv,
  dependencies: RecognizeDependencies
): Promise<Response> {
  if (request.method !== "POST") {
    return reject(
      request,
      {
        code: "METHOD_NOT_ALLOWED",
        safeMessage: "Method not allowed",
        status: 405,
      },
      { Allow: "POST" }
    );
  }
  if (!isSameOrigin(request)) {
    return reject(request, {
      category: "security",
      code: "RECOGNIZE_CROSS_ORIGIN",
      safeMessage: "Forbidden",
      status: 403,
    });
  }
  if (!isJsonContentType(request)) {
    return reject(request, {
      code: "UNSUPPORTED_MEDIA_TYPE",
      safeMessage: "Expected application/json",
      status: 415,
    });
  }
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (
    !Number.isFinite(declaredLength) ||
    declaredLength > RECOGNIZE_MAX_BODY_BYTES
  ) {
    return tooLarge(request);
  }

  return await createProxyRequestPolicy().run({
    env: { "proxy-rate-limit": env["recognize-rate-limit"] },
    fallback: {
      category: "infrastructure",
      code: "RECOGNIZE_INTERNAL_ERROR",
      expected: false,
      safeMessage: "Internal server error",
      status: 500,
    },
    identifier: "recognize",
    operation: "recognize.POST",
    request,
    run: () => recognize(request, dependencies),
  });
}
