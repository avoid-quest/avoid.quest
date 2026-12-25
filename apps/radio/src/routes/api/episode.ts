import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";

import { handleEpisodeRequest } from "@/lib/episode-relay";

export const Route = createFileRoute("/api/episode")({
  server: {
    handlers: {
      GET: ({ request }) => handleEpisodeRequest(request, env),
    },
  },
});
