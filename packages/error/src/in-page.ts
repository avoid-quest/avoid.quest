import type * as Sentry from "@sentry/core";

export interface PageSentryConfig {
  dsn: string;
  environment: string;
  release: string;
  tunnel?: string;
}

type Sdk = Pick<typeof Sentry, "captureException" | "isEnabled" | "withScope">;
type Report = (scope: Sentry.Scope) => void;
type LoadSdk = () => Promise<{
  startSentry: (config: PageSentryConfig) => Sdk;
}>;

const MOST_KEPT = 50;

let begin: (() => Promise<Sdk>) | undefined;
let sdk: Sdk | undefined;
let loading: Promise<void> | undefined;
let kept: (Report | ErrorEvent | PromiseRejectionEvent)[] = [];

function handOver(to: Sdk, what: ErrorEvent | PromiseRejectionEvent): void {
  const isRejection = "reason" in what;
  const error: unknown = isRejection
    ? what.reason
    : (what.error ?? what.message);
  const from = isRejection ? "onunhandledrejection" : "onerror";
  to.captureException(error, {
    mechanism: { handled: false, type: `auto.browser.global_handlers.${from}` },
  });
}

function keep(what: (typeof kept)[number]): void {
  if (kept.length < MOST_KEPT) {
    kept.push(what);
  }
  // oxlint-disable-next-line no-use-before-define -- the two need each other: loading Sentry stops this one
  loadSentry().catch(() => undefined);
}

async function startReporting(load: () => Promise<Sdk>): Promise<void> {
  try {
    const loaded = await load();
    sdk = loaded;
    window.removeEventListener("error", keep);
    window.removeEventListener("unhandledrejection", keep);
    const before = kept;
    kept = [];
    for (const what of before) {
      if (typeof what === "function") {
        loaded.withScope(what);
      } else {
        handOver(loaded, what);
      }
    }
  } catch (error) {
    loading = undefined;
    throw error;
  }
}

export function loadSentry(): Promise<void> {
  if (!begin) {
    return Promise.resolve();
  }
  loading ??= startReporting(begin);
  return loading;
}

export function keepErrors(
  config: PageSentryConfig,
  load: LoadSdk = () => import("./sdk")
): void {
  if (!config.dsn || begin) {
    return;
  }
  begin = async () => {
    const loaded = await load();
    return loaded.startSentry(config);
  };
  window.addEventListener("error", keep);
  window.addEventListener("unhandledrejection", keep);
}

export const isEnabled: Sdk["isEnabled"] = () =>
  sdk ? sdk.isEnabled() : begin !== undefined;

export const withScope = (report: Report): void => {
  if (sdk) {
    sdk.withScope(report);
  } else {
    keep(report);
  }
};

export const captureException: Sdk["captureException"] = (...error) =>
  sdk?.captureException(...error) ?? "";
