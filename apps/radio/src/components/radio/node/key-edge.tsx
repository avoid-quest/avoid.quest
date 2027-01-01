import { EdgeTag } from "./edge-chip";
import { BaseEdge, EdgeLabelRenderer, getBezierPath } from "./flow-adapter";
import type { FlowEdge, FlowEdgeProps } from "./flow-adapter";
import type { KeyEdgeData } from "./flow-elements";

export type KeyFlowEdge = FlowEdge<KeyEdgeData, "key">;

export function KeyEdge({
  id,
  data,
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
  markerEnd,
  style,
  interactionWidth,
}: FlowEdgeProps<KeyFlowEdge>) {
  const [path, labelX, labelY] = getBezierPath({
    sourcePosition,
    sourceX,
    sourceY,
    targetPosition,
    targetX,
    targetY,
  });
  const idle = data?.idle ?? null;
  return (
    <>
      <BaseEdge
        id={id}
        interactionWidth={interactionWidth}
        markerEnd={markerEnd}
        path={path}
        style={style}
      />
      {idle ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-auto absolute"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            <EdgeTag aria-hidden title={idle}>
              idle
            </EdgeTag>
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
