import type { PlaybackSessionRecord } from "@/lib/collections/playback-sessions";

import { compile } from "./compile";
import type { NodeGraph } from "./schema";
import { deriveNodeChannels } from "./session-channels";
import { nodeSessionRecord } from "./session-record";
import { buildNodeGraphFromTemplate } from "./templates";
import type { NodeTemplateId, NodeTemplateSources } from "./templates";

export function buildNodeSessionFromGraph(
  graph: NodeGraph,
  masterVolume = 1
): PlaybackSessionRecord {
  return nodeSessionRecord(
    graph,
    deriveNodeChannels(compile(graph)),
    masterVolume
  );
}

export function buildNodeSessionFromTemplate(
  template: NodeTemplateId,
  sources: NodeTemplateSources = {}
): PlaybackSessionRecord {
  return buildNodeSessionFromGraph(
    buildNodeGraphFromTemplate(template, sources),
    sources.masterVolume
  );
}
