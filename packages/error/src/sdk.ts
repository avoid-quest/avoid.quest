import * as Sentry from "@sentry/react";

import type { PageSentryConfig } from "./in-page";
import { makeSentryOptions } from "./index";

export function startSentry(config: PageSentryConfig) {
  if (!Sentry.getClient()) {
    Sentry.init({
      ...makeSentryOptions(config),
      integrations: [
        Sentry.breadcrumbsIntegration({
          dom: false,
          fetch: false,
          history: false,
          xhr: false,
        }),
      ],
      tunnel: config.tunnel,
    });
  }
  return {
    captureException: Sentry.captureException,
    isEnabled: Sentry.isEnabled,
    withScope: Sentry.withScope,
  };
}
