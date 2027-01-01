import * as Sentry from "@sentry/react";

import { makeSentryOptions } from "./index";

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
    async finish() {
      await Sentry.close();
      Sentry.getCurrentScope().clearBreadcrumbs();
      Sentry.getIsolationScope().clearBreadcrumbs();
      Sentry.getCurrentScope().setClient(undefined);
      return { events, text };
    },
  };
}
