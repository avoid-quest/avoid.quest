// biome-ignore lint/performance/noNamespaceImport: namespace import required by Sentry SDK
import * as Sentry from "#sentry";

export type ErrorCategory =
  | "cancellation"
  | "validation"
  | "auth"
  | "rate_limit"
  | "network"
  | "dependency"
  | "security"
  | "infrastructure"
  | "playback"
  | "unknown";

export type ErrorSeverity = "info" | "warning" | "error" | "critical";

export type AppErrorInit = {
  code: string;
  safeMessage: string;
  category: ErrorCategory;
  severity?: ErrorSeverity;
  expected?: boolean;
  status?: number;
  cause?: unknown;
  tags?: Record<string, string | number | boolean>;
  context?: Record<string, unknown>;
  reportingHandled?: boolean;
};

export type ProblemErrorPayload = {
  code: string;
  message: string;
  requestId: string;
  status: number;
  category?: ErrorCategory;
  expected?: boolean;
  severity?: ErrorSeverity;
  reportingHandled?: boolean;
};

export type AppResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ProblemErrorPayload };

const DEFAULT_SAFE_MESSAGE = "Something went wrong. Please try again.";

function normalizeSafeMessage(message: unknown): string {
  if (typeof message !== "string") {
    return DEFAULT_SAFE_MESSAGE;
  }

  const trimmed = message.trim();
  if (!trimmed) {
    return DEFAULT_SAFE_MESSAGE;
  }

  return trimmed;
}

const DEFAULT_SEVERITY_BY_CATEGORY: Record<ErrorCategory, ErrorSeverity> = {
  auth: "warning",
  cancellation: "info",
  dependency: "error",
  infrastructure: "critical",
  network: "error",
  playback: "error",
  rate_limit: "warning",
  security: "critical",
  unknown: "error",
  validation: "warning",
};

const DEFAULT_STATUS_BY_CATEGORY: Record<ErrorCategory, number> = {
  auth: 401,
  cancellation: 499,
  dependency: 502,
  infrastructure: 500,
  network: 502,
  playback: 500,
  rate_limit: 429,
  security: 403,
  unknown: 500,
  validation: 400,
};

let currentApp = "unknown";

// @effect-diagnostics-next-line extendsNativeError:off -- framework-agnostic error package without an Effect dependency
export class AppError extends Error {
  readonly code: string;
  readonly safeMessage: string;
  readonly category: ErrorCategory;
  readonly severity: ErrorSeverity;
  readonly expected: boolean;
  readonly status: number;
  readonly tags?: Record<string, string | number | boolean>;
  readonly context?: Record<string, unknown>;
  readonly reportingHandled: boolean;

  constructor(init: AppErrorInit) {
    const safeMessage = normalizeSafeMessage(init.safeMessage);
    super(safeMessage, { cause: init.cause });
    this.name = "AppError";
    this.code = init.code;
    this.safeMessage = safeMessage;
    this.category = init.category;
    this.severity =
      init.severity ?? DEFAULT_SEVERITY_BY_CATEGORY[init.category];
    this.expected =
      init.expected ??
      (init.category === "validation" ||
        init.category === "auth" ||
        init.category === "rate_limit" ||
        init.category === "cancellation");
    this.status = init.status ?? DEFAULT_STATUS_BY_CATEGORY[init.category];
    this.tags = init.tags;
    this.context = init.context;
    this.reportingHandled = init.reportingHandled ?? false;
  }
}

/** An error whose words name something of the visitor's, for the screen. Sentry hears only its kind. */
// @effect-diagnostics-next-line extendsNativeError:off -- framework-agnostic error package without an Effect dependency
export class PrivateError extends Error {
  override readonly name = "PrivateError";
}

export function ok<T>(data: T): AppResult<T> {
  return { data, ok: true };
}

export function fail(
  error: AppError,
  requestId: string,
  reportingHandled = error.reportingHandled
): Extract<AppResult<never>, { ok: false }> {
  return {
    error: {
      category: error.category,
      code: error.code,
      expected: error.expected,
      message: error.safeMessage,
      reportingHandled,
      requestId,
      severity: error.severity,
      status: error.status,
    },
    ok: false,
  };
}

export function toAppError(
  error: unknown,
  fallback: Omit<AppErrorInit, "cause">
): AppError {
  if (error instanceof AppError) {
    return error;
  }

  // The caller owns cancellation intent. An AbortError can also be a
  // terminal playback or network failure, so retain its classification.
  return new AppError({
    ...fallback,
    cause: error,
  });
}

export function shouldReportToSentry(error: AppError): boolean {
  if (error.severity === "critical") {
    return true;
  }
  if (error.category === "security" || error.category === "infrastructure") {
    return true;
  }
  if (error.expected) {
    return false;
  }
  return true;
}

/** Restore classification and only retain explicitly established reporting ownership. */
export function fromProblemError(payload: ProblemErrorPayload): AppError {
  const category =
    payload.category ?? (payload.status >= 500 ? "dependency" : "validation");
  return new AppError({
    category,
    code: payload.code,
    expected: payload.expected,
    reportingHandled: payload.reportingHandled ?? false,
    safeMessage: payload.message,
    severity: payload.severity,
    status: payload.status,
    tags: { request_id: payload.requestId },
  });
}

function parseAppName(release: string): string {
  const [name] = release.split("@");
  return name || "unknown";
}

// Sentry v11 replaced `sendDefaultPii` with `dataCollection`, which collects
// everything when unset. These values reproduce v10's `sendDefaultPii: false`,
// as listed in Sentry's v10-to-v11 migration guide. The type names every
// category, so an update that adds one fails the type check here.
const PII_HEADER_DENYLIST = {
  deny: ["forwarded", "-ip", "remote-", "via", "-user", "referer", "referrer"],
};
const DATA_COLLECTION = {
  cookies: false,
  databaseQueryData: false,
  frameContextLines: 5,
  genAI: { inputs: false, outputs: false },
  graphQL: { document: false, variables: false },
  httpBodies: [],
  httpHeaders: { request: PII_HEADER_DENYLIST, response: PII_HEADER_DENYLIST },
  mcp: { inputs: false, outputs: false },
  queues: false,
  stackFrameVariables: false,
  urlQueryParams: false,
  userInfo: false,
} satisfies Sentry.ExhaustiveDataCollection;

export function makeSentryOptions(config: {
  dsn: string;
  environment: string;
  release: string;
}) {
  currentApp = parseAppName(config.release);

  return {
    // v11 attaches synthetic stack traces to messages by default; v10 did not.
    attachStacktrace: false,
    beforeBreadcrumb(breadcrumb: Sentry.Breadcrumb) {
      return breadcrumb.category === "console" || breadcrumb.type === "http"
        ? null
        : breadcrumb;
    },
    beforeSend: filterSentryEvent,
    beforeSendLog: () => null,
    beforeSendMetric: () => null,
    dataCollection: DATA_COLLECTION,
    dsn: config.dsn,
    environment: config.environment,
    maxBreadcrumbs: 50,
    release: config.release,
    sampleRate: 1,
    tracesSampleRate: 0,
  } as const satisfies Sentry.Options;
}

export function shouldDropKnownBrowserApiNoise(
  event: Sentry.ErrorEvent | Sentry.Event
): boolean {
  const values = event.exception?.values;
  if (!values || values.length === 0) {
    return false;
  }

  // A linked exception must not silence an unrelated primary failure.
  return (
    values.length === 1 &&
    values[0]?.value === "Error invoking post: Method not found" &&
    // Which of the two depends on whether Sentry was there when the timer was set.
    (values[0]?.mechanism?.type ===
      "auto.browser.browserapierrors.setTimeout" ||
      values[0]?.mechanism?.type === "auto.browser.global_handlers.onerror")
  );
}

/** They quote what they were given: a saved text, a row of storage, a field of a backup. */
const QUOTING_KINDS = new Set([
  "$ZodError",
  "CollectionOperationError",
  "LocalStorageCollectionError",
  "PrivateError",
  "SchemaError",
  "SchemaValidationError",
  "SyntaxError",
  "ZodError",
]);
const URL_RE = /\b[a-z][\w+.-]*:\/\/[^\s"'`<>)]+/giu;
/** A whole address, or only its host, by name or number. */
const ADDRESS_RE =
  /\b[a-z][\w+.-]*:\/\/[^\s"'`<>)]+|(?<![\w/-])(?:[\w-]+\.)+[a-z][a-z\d-]+(?::\d+)?(?![\w(])|\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/giu;
/** The browser's words about code, where a dot is no host: `player.pause is not a function`. */
const ABOUT_CODE_RE =
  /\b(?:undefined|null|not a function|not a constructor|not iterable|not defined)\b/u;

/** An own address stays, as it says which file didn't load, but not what it was asked for. */
const cutAddress = (address: string): string => {
  const own: string | undefined = globalThis.location?.origin;
  return own && address.startsWith(`${own}/`)
    ? (address.split(/[?#]/u, 1)[0] ?? own)
    : "[address]";
};

/** `words` without the addresses in them, which can be a station's that a visitor added. */
const withoutAddresses = (words: string): string =>
  words.replaceAll(ABOUT_CODE_RE.test(words) ? URL_RE : ADDRESS_RE, cutAddress);

const failureOf = (operation: unknown) => `${String(operation)} failed`;

/** Says only which operation failed, in place of the error's own words and those of its causes. */
function withoutWords<TEvent extends Sentry.Event>(
  event: TEvent,
  operation: string
): TEvent {
  for (const exception of event.exception?.values ?? []) {
    exception.value = failureOf(operation);
  }
  delete event.message;
  delete event.logentry;
  return event;
}

function cutPrivateWords(event: Sentry.ErrorEvent): void {
  for (const exception of event.exception?.values ?? []) {
    const { type = "", value = "" } = exception;
    if (value === failureOf(event.tags?.operation)) {
      continue;
    }
    // Some browsers' DOMExceptions have their kind in the words.
    const kinds = [type, value.split(":", 1)[0] ?? ""];
    exception.value = kinds.some((kind) => QUOTING_KINDS.has(kind))
      ? "(left out, as it can quote data)"
      : withoutAddresses(value);
  }
  if (event.message) {
    event.message = withoutAddresses(event.message);
  }
  // The SDK puts a thrown object there, whatever it holds.
  delete event.extra?.__serialized__;
}

export function filterSentryEvent(
  event: Sentry.ErrorEvent,
  hint: Sentry.EventHint
): Sentry.ErrorEvent | null {
  const data: unknown = hint.data;
  const error =
    typeof data === "object" &&
    data !== null &&
    "appError" in data &&
    data.appError instanceof AppError
      ? data.appError
      : hint.originalException;
  if (
    isAbortPlaybackError(error) ||
    (error instanceof AppError &&
      (error.reportingHandled || !shouldReportToSentry(error)))
  ) {
    return null;
  }
  // Share links keep a local backup in the fragment. The SDK's query control
  // deliberately leaves fragments intact, so remove this one URL component.
  if (event.request?.url) {
    event.request.url = event.request.url.split("#", 1)[0];
  }
  if (shouldDropKnownBrowserApiNoise(event)) {
    return null;
  }
  cutPrivateWords(event);
  return event;
}

export function createRequestId(request: Request): string {
  const incoming = request.headers.get("x-request-id")?.trim();
  if (incoming) {
    return incoming;
  }

  try {
    return crypto.randomUUID();
  } catch {
    return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function createRandomRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function asStringTagValue(value: string | number | boolean): string {
  if (typeof value === "string") {
    return value;
  }
  return String(value);
}

const MAX_UNKNOWN_REJECTION_MESSAGE = 200;

/** Sentry-facing summary only. Never JSON-serialize arbitrary objects. */
function describeUnknownRejection(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return "Empty string rejection";
    }
    return trimmed.length > MAX_UNKNOWN_REJECTION_MESSAGE
      ? `${trimmed.slice(0, MAX_UNKNOWN_REJECTION_MESSAGE)}…`
      : trimmed;
  }
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value);
  }
  if (typeof value === "symbol") {
    return value.description ? `Symbol(${value.description})` : "Symbol()";
  }
  if (typeof value === "function") {
    return `Function(${value.name || "anonymous"})`;
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "object") {
    const name = value.constructor?.name;
    return name && name !== "Object" ? `Object(${name})` : "Object";
  }
  return "unknown";
}

function toReportableException(appError: AppError): {
  exception: Error;
  withAppErrorHint: boolean;
} {
  if (appError.cause instanceof Error) {
    return { exception: appError.cause, withAppErrorHint: true };
  }
  if (appError.cause !== undefined && appError.cause !== null) {
    // Non-Error rejections used to report only the generic AppError safe
    // message (RADIO-26). Promote a typed Error so the event value is useful
    // while keeping the original value on `cause` for local debugging.
    const promoted = new Error(describeUnknownRejection(appError.cause), {
      cause: appError.cause,
    });
    promoted.name = "NonErrorRejection";
    return { exception: promoted, withAppErrorHint: true };
  }
  return { exception: appError, withAppErrorHint: false };
}

function resolveCaptureError(error: unknown): AppError {
  return toAppError(error, {
    category: "unknown",
    code: "UNEXPECTED_ERROR",
    expected: false,
    safeMessage: DEFAULT_SAFE_MESSAGE,
    severity: "error",
    status: 500,
  });
}

/** Reports what was thrown as it is, and says whether anybody took it. */
export const reportException = (error: unknown): boolean =>
  Sentry.isEnabled() && Boolean(Sentry.captureException(error));

export function captureError(
  error: unknown,
  meta: {
    operation: string;
    surface: "ui" | "server-fn" | "api-route";
    requestId?: string;
    fingerprint?: string[];
    tags?: Record<string, string | number | boolean>;
    /**
     * In a page an error's own words can quote what the visitor typed, saved or named, so only the
     * operation is told. Set this where they can't, and are needed.
     */
    keepsWords?: boolean;
  }
): string | undefined {
  const appError = resolveCaptureError(error);
  const { keepsWords = meta.surface !== "ui" } = meta;

  if (
    appError.reportingHandled ||
    !shouldReportToSentry(appError) ||
    !Sentry.isEnabled()
  ) {
    return;
  }

  let eventId: string | undefined;

  Sentry.withScope((scope) => {
    scope.setTag("app", currentApp);
    scope.setTag("surface", meta.surface);
    scope.setTag("operation", meta.operation);
    scope.setTag("error_code", appError.code);
    scope.setTag("error_category", appError.category);
    scope.setTag("error_severity", appError.severity);
    scope.setTag("error_expected", String(appError.expected));

    if (!keepsWords) {
      scope.addEventProcessor((event) => withoutWords(event, meta.operation));
    }

    if (meta.requestId) {
      scope.setTag("request_id", meta.requestId);
    }

    for (const [key, value] of Object.entries({
      ...appError.tags,
      ...meta.tags,
    })) {
      scope.setTag(key, asStringTagValue(value));
    }

    if (meta.fingerprint && meta.fingerprint.length > 0) {
      scope.setFingerprint(["{{ default }}", ...meta.fingerprint]);
    }

    if (appError.context) {
      scope.setContext("application", appError.context);
    }
    scope.setLevel(
      appError.severity === "critical" ? "fatal" : appError.severity
    );
    scope.setContext("app_error", {
      category: appError.category,
      code: appError.code,
      expected: appError.expected,
      severity: appError.severity,
      status: appError.status,
    });

    if (meta.requestId) {
      scope.setContext("request", { id: meta.requestId });
    }

    // Keep native same-cause dedupe and LinkedErrors' original exception.
    // The hint carries the authoritative wrapper policy only to beforeSend.
    const reportable = toReportableException(appError);
    eventId = reportable.withAppErrorHint
      ? Sentry.captureException(reportable.exception, {
          data: { appError },
        })
      : Sentry.captureException(reportable.exception);
  });

  return eventId;
}

export function problemJson(
  error: unknown,
  requestId: string
): ProblemErrorPayload {
  const appError = resolveCaptureError(error);

  return {
    code: appError.code,
    message: appError.safeMessage,
    requestId,
    status: appError.status,
  };
}

export function problemResponse(
  error: unknown,
  options: {
    requestId?: string;
    headers?: HeadersInit;
  }
): Response {
  const requestId = options.requestId ?? createRandomRequestId();
  const payload = problemJson(error, requestId);

  const headers = new Headers(options.headers);
  headers.set("content-type", "application/json");
  headers.set("x-request-id", requestId);

  return Response.json(payload, {
    headers,
    status: payload.status,
  });
}

export function withRequestIdHeader(
  response: Response,
  requestId: string
): Response {
  const headers = new Headers(response.headers);
  headers.set("x-request-id", requestId);

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

export async function runApiRoute(options: {
  request: Request;
  operation: string;
  run: (ctx: { requestId: string }) => Promise<Response>;
  fallback?: Omit<AppErrorInit, "cause">;
  errorHeaders?:
    | HeadersInit
    | ((ctx: { request: Request; requestId: string }) => HeadersInit);
}): Promise<Response> {
  const requestId = createRequestId(options.request);

  try {
    const response = await options.run({ requestId });
    return withRequestIdHeader(response, requestId);
  } catch (error) {
    const fallback = options.fallback ?? {
      category: "infrastructure" as const,
      code: "API_ROUTE_ERROR",
      expected: false,
      safeMessage: DEFAULT_SAFE_MESSAGE,
      severity: "critical" as const,
      status: 500,
    };
    const appError = toAppError(error, fallback);

    captureError(appError, {
      operation: options.operation,
      requestId,
      surface: "api-route",
    });

    const headers =
      typeof options.errorHeaders === "function"
        ? options.errorHeaders({ request: options.request, requestId })
        : options.errorHeaders;

    return problemResponse(appError, { headers, requestId });
  }
}

export async function runServerFn<T>(options: {
  operation: string;
  requestId?: string;
  fallback: Omit<AppErrorInit, "cause">;
  run: () => Promise<T>;
}): Promise<AppResult<T>> {
  const requestId = options.requestId ?? createRandomRequestId();

  try {
    const data = await options.run();
    return ok(data);
  } catch (error) {
    const appError = toAppError(error, options.fallback);
    const eventId = captureError(appError, {
      operation: options.operation,
      requestId,
      surface: "server-fn",
    });
    return fail(appError, requestId, appError.reportingHandled || !!eventId);
  }
}

export function hostFromUrl(url?: string): string {
  if (!url) {
    return "unknown";
  }

  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
}

type PlaybackMode = "single" | "node" | "dj";
type RetryPhase = "initial" | "fallback-no-cors" | "fallback-proxy" | "none";

export type PlaybackTelemetryPayload = {
  mode: PlaybackMode;
  radioName?: string;
  radioId?: string | number;
  streamUrl?: string;
  streamHost?: string;
  errorCode: string;
  errorMessage: string;
  retryPhase?: RetryPhase;
};

/** Recognize raw SDK aborts; handled errors retain their caller's policy. */
export function isAbortPlaybackError(
  error: unknown,
  _message?: string
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

export function capturePlaybackError(
  error: unknown,
  payload: PlaybackTelemetryPayload
): string | undefined {
  const streamHost = payload.streamHost ?? hostFromUrl(payload.streamUrl);
  const appError = toAppError(error, {
    category: "playback",
    code: payload.errorCode,
    expected: false,
    safeMessage: normalizeSafeMessage(payload.errorMessage),
  });
  return captureError(appError, {
    fingerprint: ["radio-playback", payload.mode, appError.code],
    keepsWords: true,
    operation: "playback",
    surface: "ui",
    tags: {
      feature: "radio-playback",
      mode: payload.mode,
      retry_phase: payload.retryPhase ?? "none",
      stream_host: streamHost,
    },
  });
}
