/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes handlers */
import { cn, Popover, PopoverContent, PopoverTrigger } from "@avoid.quest/ui";

import { cablePath } from "./cable-path";
import { EDGE_CHIP } from "./edge-chip";
import { BaseEdge, EdgeLabelRenderer } from "./flow-adapter";
import type { FlowEdge, FlowEdgeProps } from "./flow-adapter";
import { unappliedTag } from "./flow-elements";
import type { ControlEdgeData } from "./flow-elements";
import { ModulationCableControls } from "./modulation-cables";
import { keepControlKeys } from "./module-frame";

type ControlFlowEdge = FlowEdge<ControlEdgeData, "control">;

/**
 * A modulation cable: a dashed wire in the primary colour, its target
 * parameter and depth on a tag that opens its controls. One the runtime
 * doesn't apply, such as into an effect on the compatibility engine, fades
 * like a muted one and its tag says "not applied", titled with why.
 */
export function ControlEdge(props: FlowEdgeProps<ControlFlowEdge>) {
  const [path, labelX, labelY] = cablePath(props);
  const { depth = 1, label = "Control", muted = false } = props.data ?? {};
  const unapplied = props.data?.unapplied ?? null;
  // Beside a phone's column there is room for a number.
  const isBow = props.sourcePosition === props.targetPosition;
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
                <button
                  aria-label={`Edit ${label} modulation${unapplied ? `, ${unappliedTag(unapplied)}: ${unapplied.why}` : ""}`}
                  className={cn(
                    EDGE_CHIP,
                    "hover:text-foreground",
                    !unapplied && "border-primary/30 text-primary"
                  )}
                  title={unapplied?.why}
                  type="button"
                />
              }
            >
              {isBow ? null : `${label} · `}
              {Math.round(depth * 100)}%
              {unapplied && !isBow ? ` · ${unappliedTag(unapplied)}` : null}
            </PopoverTrigger>
            <PopoverContent
              className="w-64 p-3"
              onKeyDown={keepControlKeys}
              side="top"
            >
              <ModulationCableControls edgeId={props.id} />
            </PopoverContent>
          </Popover>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
