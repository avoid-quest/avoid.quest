import { createFileRoute } from "@tanstack/react-router";

import { edgeStore } from "@/lib/metadata/edge-store";
import { createRadioGuide } from "@/lib/metadata/guide";

const guide = createRadioGuide({ store: edgeStore });

export const Route = createFileRoute("/guide.xml")({
  server: { handlers: { GET: () => guide.handle() } },
});
