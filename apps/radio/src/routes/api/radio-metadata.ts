import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";

import { edgeStore } from "@/lib/metadata/edge-store";
import { createRadioMetadataWorkflow } from "@/lib/metadata/metadata-workflow";
import { createProxyRouteRegistration } from "@/lib/proxy/proxy-route-registration";

export const Route = createFileRoute("/api/radio-metadata")({
  server: createProxyRouteRegistration({
    createWorkflow: () => createRadioMetadataWorkflow({ store: edgeStore }),
    env,
    identifier: "radio-metadata",
    internalErrorCode: "RADIO_METADATA_INTERNAL_ERROR",
    operation: "radio-metadata.GET",
  }),
});
