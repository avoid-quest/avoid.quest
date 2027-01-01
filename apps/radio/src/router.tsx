import { keepErrors } from "@avoid.quest/error/client";
import { createRouter } from "@tanstack/react-router";

import { CLIENT_SENTRY_TUNNEL, readClientSentryDsn } from "@/lib/sentry/tunnel";

import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
  });
  if (!router.isServer) {
    keepErrors({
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
