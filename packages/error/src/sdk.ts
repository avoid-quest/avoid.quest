// biome-ignore lint/performance/noNamespaceImport: namespace import required by Sentry SDK
import * as Sentry from "@sentry/react";

import type { PageSentryConfig } from "./in-page";
import { makeSentryOptions } from "./index";

export function startSentry(config: PageSentryConfig) {
  if (!Sentry.getClient()) {
    Sentry.init({
      ...makeSentryOptions(config),
      // Stream paths and console arguments can contain private URLs. Keep SDK
      // event breadcrumbs; callers attach bounded application context separately.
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
  // Not all of Sentry: a bundler would keep every part of it.
  return {
    captureException: Sentry.captureException,
    isEnabled: Sentry.isEnabled,
    withScope: Sentry.withScope,
  };
}
