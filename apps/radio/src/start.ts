import {
  sentryGlobalFunctionMiddleware,
  sentryGlobalRequestMiddleware,
} from "@sentry/tanstackstart-react";
import { createCsrfMiddleware, createStart } from "@tanstack/react-start";

import {
  appErrorSerialization,
  reportServerFnFailures,
} from "@/lib/app-error-serialization";

export const startInstance = createStart(() => ({
  // Sentry's runs first, so it sees what `reportServerFnFailures` rethrows.
  functionMiddleware: [sentryGlobalFunctionMiddleware, reportServerFnFailures],
  requestMiddleware: [
    sentryGlobalRequestMiddleware,
    createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === "serverFn" }),
  ],
  serializationAdapters: [appErrorSerialization],
}));
