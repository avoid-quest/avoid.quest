import { cablePath } from "./cable-path";
import { BaseEdge } from "./flow-adapter";
import type { FlowEdgeProps } from "./flow-adapter";

/** An ordinary cable on a phone. */
export function PhoneCable(props: FlowEdgeProps) {
  const [path] = cablePath(props);
  return (
    <BaseEdge
      id={props.id}
      interactionWidth={props.interactionWidth}
      path={path}
      style={props.style}
    />
  );
}
