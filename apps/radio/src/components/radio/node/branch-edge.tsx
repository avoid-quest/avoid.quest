/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { cn, Popover, PopoverContent, PopoverTrigger } from "@avoid.quest/ui";

import { BranchControls, branchSummary } from "./branch-controls";
import { EdgeButton } from "./edge-chip";
import { BaseEdge, EdgeLabelRenderer, getBezierPath } from "./flow-adapter";
import type { FlowEdge, FlowEdgeProps } from "./flow-adapter";
import type { BranchEdgeData } from "./flow-elements";
import { keepControlKeys } from "./module-frame";

/**
 * Branch Edge
 *
 * A cable out of a Split, Stereo Split or Band Split is a branch, and it
 * carries that branch's gain, pan, mute and solo. It draws as a plain wire
 * with a small tag at its middle ("2", "L", "Mid", plus what is set), and
 * the tag opens the branch's controls. The inspector lists the same
 * controls for every branch, so a phone reaches them from the Rack.
 */

export type BranchFlowEdge = FlowEdge<BranchEdgeData, "branch">;

/** A branch cable on the canvas: the wire, and its tag with the controls. */
export function BranchEdge({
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
}: FlowEdgeProps<BranchFlowEdge>) {
  const [path, labelX, labelY] = getBezierPath({
    sourcePosition,
    sourceX,
    sourceY,
    targetPosition,
    targetX,
    targetY,
  });
  if (!data) {
    return <BaseEdge id={id} markerEnd={markerEnd} path={path} />;
  }
  const summary = branchSummary(data);
  const described = [data.name, ...summary].join(", ");
  return (
    <>
      <BaseEdge
        id={id}
        interactionWidth={interactionWidth}
        markerEnd={markerEnd}
        path={path}
        style={style}
      />
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan absolute"
          onKeyDown={keepControlKeys}
          role="presentation"
          style={{
            pointerEvents: "all",
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
          }}
        >
          <Popover>
            <PopoverTrigger
              render={
                <EdgeButton
                  aria-label={`${described}: branch settings`}
                  isMuted={data.muted}
                  light={data.solo ? "solo" : null}
                  title={`${described}. Level is base + cable trim. Click for cable trim, pan, mute and solo`}
                />
              }
            >
              <span className={cn(data.muted && "line-through")}>
                {data.tag}
              </span>
              {summary.length > 0 ? (
                <span className="text-muted-foreground">
                  {summary.join(" · ")}
                </span>
              ) : null}
            </PopoverTrigger>
            <PopoverContent
              align="center"
              className="w-auto"
              flush
              onKeyDown={keepControlKeys}
              side="top"
            >
              <div className="flex flex-col gap-2.5 p-2">
                <p className="mb-1.5 text-xs font-medium">{data.name}</p>
                <BranchControls data={data} edgeId={id} />
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
