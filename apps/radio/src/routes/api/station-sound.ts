import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";

import { handleStationSoundRequest } from "@/lib/recognize/station-sound";

export const Route = createFileRoute("/api/station-sound")({
  server: {
    handlers: {
      GET: ({ request }) => handleStationSoundRequest(request, env),
    },
  },
});
