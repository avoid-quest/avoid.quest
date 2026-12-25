import { keepErrors } from "@avoid.quest/error/client";
import { createRouter } from "@tanstack/react-router";

import { CLIENT_SENTRY_TUNNEL, readClientSentryDsn } from "@/lib/sentry/tunnel";

// Import the generated route tree
import { routeTree } from "./routeTree.gen";

// Create a new router instance
export const getRouter = () => {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
  });
  if (!router.isServer) {
    keepErrors({
      // Errors go to a person's mailbox, so a browser that a program drives sends none.
      dsn: navigator.webdriver
        ? ""
        : readClientSentryDsn(window.location.hostname),
      environment: import.meta.env.MODE,
      release: __SENTRY_RELEASE__,
      tunnel: CLIENT_SENTRY_TUNNEL,
    });
  }

  return router;
};
