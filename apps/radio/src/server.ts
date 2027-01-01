import { makeSentryOptions } from "@avoid.quest/error";
import { withSentry } from "@sentry/cloudflare";
import handler from "@tanstack/react-start/server-entry";

import "./router";
import "./start";

type SentryEnv = {
  RADIO_SENTRY_DSN?: string;
  SENTRY_DSN?: string;
};

export default withSentry<SentryEnv>(
  (env: SentryEnv) =>
    makeSentryOptions({
      dsn: (env.RADIO_SENTRY_DSN || env.SENTRY_DSN || "").trim(),
      environment: import.meta.env.MODE,
      release: __SENTRY_RELEASE__,
    }),
  { fetch: (request) => handler.fetch(request) }
);
