import { Popover, PopoverContent, PopoverTrigger } from "@avoid.quest/ui";

import { EdgeButton } from "./edge-chip";
import { BaseEdge, EdgeLabelRenderer, getBezierPath } from "./flow-adapter";
import type { FlowEdge, FlowEdgeProps } from "./flow-adapter";
import { unappliedTag } from "./flow-elements";
import type { ControlEdgeData } from "./flow-elements";
import { ModulationCableControls } from "./modulation-cables";
import { keepControlKeys } from "./module-frame";

type ControlFlowEdge = FlowEdge<ControlEdgeData, "control">;

export function ControlEdge(props: FlowEdgeProps<ControlFlowEdge>) {
  const [path, labelX, labelY] = getBezierPath(props);
  const { depth = 1, label = "Control", muted = false } = props.data ?? {};
  const unapplied = props.data?.unapplied ?? null;
  return (
    <>
      <BaseEdge
        id={props.id}
        interactionWidth={props.interactionWidth}
        path={path}
        style={{
          ...props.style,
          opacity: muted || (unapplied && !unapplied.partly) ? 0.35 : 0.8,
          stroke: "var(--primary)",
          strokeDasharray: "4 4",
        }}
      />
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan pointer-events-auto absolute"
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
          }}
        >
          <Popover>
            <PopoverTrigger
              render={
                <EdgeButton
                  aria-label={`Edit ${label} modulation${unapplied ? `, ${unappliedTag(unapplied)}: ${unapplied.why}` : ""}`}
                  light={unapplied ? null : "modulation"}
                  title={unapplied?.why}
                />
              }
            >
              {label} · {Math.round(depth * 100)}%
              {unapplied ? ` · ${unappliedTag(unapplied)}` : null}
            </PopoverTrigger>
            <PopoverContent
              className="w-64"
              flush
              onKeyDown={keepControlKeys}
              side="top"
            >
              <div className="p-3">
                <ModulationCableControls edgeId={props.id} />
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
