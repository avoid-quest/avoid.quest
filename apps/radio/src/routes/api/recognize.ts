/** biome-ignore-all lint/suspicious/useAwait: needed for server-only */

import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";

import { handleRecognizeRequest } from "@/lib/recognize/endpoint";

export const Route = createFileRoute("/api/recognize")({
  server: {
    handlers: {
      // Every method reaches the handler, which answers non-POST with 405.
      ANY: ({ request }) => handleRecognizeRequest(request, env),
    },
  },
});
