import {
  useNodeSessionGraph,
  useNodeSources,
} from "@/lib/hooks/use-node-session";
import { getNodePlayback } from "@/lib/node-playback";

import { EmptyHint } from "../empty-hint";
import { inputFeedback } from "./flow-elements";
import { NodeMasterControls } from "./node-master";
import { NodeSourceRow, RepickFileRow, repickFiles } from "./node-source-row";
import type { NodeLaneControls } from "./node-source-row";

export function NodeStage({
  controls = getNodePlayback(),
}: {
  controls?: NodeLaneControls;
}) {
  const graph = useNodeSessionGraph();
  const { sources } = useNodeSources();
  const repick = repickFiles(graph).filter(
    (file) => !sources.some((source) => source.id === file.id)
  );

  return (
    <div className="flex flex-col gap-2">
      <NodeMasterControls className="border-border-subtle bg-card/50 rounded-lg border p-2" />
      {sources.length > 0 || repick.length > 0 ? (
        <ul aria-label="Sources" className="flex flex-col gap-1">
          {sources.map((source) => (
            <li key={source.id}>
              <NodeSourceRow
                controls={controls}
                feedback={inputFeedback(graph, source.id)}
                muted={source.isMuted}
                nodeId={source.id}
                radio={source.radio}
                volume={source.volume}
              />
            </li>
          ))}
          {repick.map((file) => (
            <RepickFileRow key={file.id} nodeId={file.id} radio={file.radio} />
          ))}
        </ul>
      ) : (
        <EmptyHint className="max-md:my-4">Search to add a station</EmptyHint>
      )}
    </div>
  );
}
