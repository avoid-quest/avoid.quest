import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";

import { handleRecognizeRequest } from "@/lib/recognize/endpoint";

export const Route = createFileRoute("/api/recognize")({
  server: {
    handlers: {
      ANY: ({ request }) => handleRecognizeRequest(request, env),
    },
  },
});
