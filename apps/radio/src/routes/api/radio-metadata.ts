import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";

import { workerMetadataCache } from "@/lib/metadata/edge-cache";
import { createRadioMetadataWorkflow } from "@/lib/metadata/metadata-workflow";
import { createProxyRouteRegistration } from "@/lib/proxy/proxy-route-registration";

export const Route = createFileRoute("/api/radio-metadata")({
  server: createProxyRouteRegistration({
    createWorkflow: () =>
      createRadioMetadataWorkflow({ cache: workerMetadataCache }),
    env,
    identifier: "radio-metadata",
    internalErrorCode: "RADIO_METADATA_INTERNAL_ERROR",
    operation: "radio-metadata.GET",
  }),
});
