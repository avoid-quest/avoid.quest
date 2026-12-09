/** biome-ignore-all lint/suspicious/useAwait: needed for server-only */

import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";

import { handleFeedbackRequest } from "@/lib/feedback/endpoint";

export const Route = createFileRoute("/api/feedback")({
  server: {
    handlers: {
      GET: ({ request }) => handleFeedbackRequest(request, env),
      POST: ({ request }) => handleFeedbackRequest(request, env),
    },
  },
});
