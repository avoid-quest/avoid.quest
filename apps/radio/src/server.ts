import { makeSentryOptions } from "@avoid.quest/error";
import { withSentry } from "@sentry/cloudflare";
import handler from "@tanstack/react-start/server-entry";

// Start loads both inside the first request. Loaded here, they count as startup and not towards its CPU limit.
import "./router";
import "./start";

type SentryEnv = {
  RADIO_SENTRY_DSN?: string;
  SENTRY_DSN?: string;
};

// withSentry owns per-request isolation and waitUntil delivery in Workers.
export default withSentry<SentryEnv>(
  (env: SentryEnv) =>
    makeSentryOptions({
      dsn: (env.RADIO_SENTRY_DSN || env.SENTRY_DSN || "").trim(),
      environment: import.meta.env.MODE,
      release: __SENTRY_RELEASE__,
    }),
  // On its own it would take the Worker's bindings for Start's options.
  { fetch: (request) => handler.fetch(request) }
);
