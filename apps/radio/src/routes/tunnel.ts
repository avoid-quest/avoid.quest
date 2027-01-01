/** biome-ignore-all lint/suspicious/useAwait: needed for server-only */

import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";

import { readClientSentryDsn } from "@/lib/sentry/tunnel";
import { handleSentryTunnelRequest } from "@/lib/sentry/tunnel-service";

function readRuntimeSentryDsn(): string | undefined {
  return env.RADIO_SENTRY_DSN || env.SENTRY_DSN || undefined;
}

export const Route = createFileRoute("/tunnel")({
  server: {
    handlers: {
      POST: ({ request }) =>
        handleSentryTunnelRequest(request, {
          fallbackDsn: readClientSentryDsn(new URL(request.url).hostname),
          runtimeDsn: readRuntimeSentryDsn(),
        }),
    },
  },
});
