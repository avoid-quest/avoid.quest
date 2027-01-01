// biome-ignore lint/performance/noNamespaceImport: the installed SDK builds the events
import * as Sentry from "@sentry/react";

import { makeSentryOptions } from "./index";

/** For tests: the real SDK with Radio's settings, which keeps what would leave instead of sending it. */
export function openSentry() {
  const events: Sentry.Event[] = [];
  let text = "";
  Sentry.init({
    ...makeSentryOptions({
      dsn: "http://key@localhost/42",
      environment: "test",
      release: "radio@test",
    }),
    transport: () => ({
      flush: () => Promise.resolve(true),
      send: (envelope) => {
        text += JSON.stringify(envelope);
        return Promise.resolve({ statusCode: 200 });
      },
    }),
  });
  Sentry.getClient()?.on("beforeSendEvent", (event) => events.push(event));
  return {
    /** Ends it, and gives the events and all that would have left as text. It waits on the real clock. */
    async finish() {
      await Sentry.close();
      Sentry.getCurrentScope().clearBreadcrumbs();
      Sentry.getIsolationScope().clearBreadcrumbs();
      Sentry.getCurrentScope().setClient(undefined);
      return { events, text };
    },
  };
}
