import {
  sentryGlobalFunctionMiddleware,
  sentryGlobalRequestMiddleware,
} from "@sentry/tanstackstart-react";
import {
  createCsrfMiddleware,
  createIsomorphicFn,
  createStart,
} from "@tanstack/react-start";

import { appErrorSerialization } from "@/lib/app-error-serialization";

const sentryMiddleware = createIsomorphicFn()
  .server(() => ({
    onFunction: [sentryGlobalFunctionMiddleware],
    onRequest: [sentryGlobalRequestMiddleware],
  }))
  .client(() => ({ onFunction: [], onRequest: [] }));

export const startInstance = createStart(() => ({
  functionMiddleware: sentryMiddleware().onFunction,
  requestMiddleware: [
    ...sentryMiddleware().onRequest,
    createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === "serverFn" }),
  ],
  serializationAdapters: [appErrorSerialization],
}));
