import { cn } from "@avoid.quest/ui";
import type { ReactNode } from "react";

import { portHandleId } from "@/lib/node-graph/catalogue";
import { portKey } from "@/lib/node-graph/palette";

import { usePortHint } from "./connection-hints";
import {
  Handle,
  Position,
  useConnection,
  useConnectionStore,
  useNodeConnections,
  useNodeId,
  useUpdateNodeInternals,
} from "./flow-adapter";
import { FlowPortsProvider, nodePortState } from "./module-frame";
import type { FlowPorts, NodePortProps } from "./module-frame";

export function CanvasPort({
  type,
  port,
  label,
  ariaLabel,
  position,
  style,
  className,
}: NodePortProps) {
  const handle = portHandleId(port);
  const handleType = port.direction === "in" ? "target" : "source";
  const nodeId = useNodeId() ?? "";
  const cables = useNodeConnections({ handleId: handle, handleType });
  const dragFrom = useConnection((connection) =>
    connection.inProgress
      ? portKey(connection.fromNode.id, connection.fromHandle.id ?? "")
      : null
  );
  const tapFrom = useConnectionStore(({ connectionClickStartHandle: tapped }) =>
    tapped ? portKey(tapped.nodeId, tapped.id ?? "") : null
  );
  const hint = usePortHint(dragFrom ?? tapFrom, portKey(nodeId, handle));
  const state = nodePortState({
    cables: cables.length,
    hint,
    label,
    port,
    type,
  });
  return (
    <Handle
      aria-label={ariaLabel}
      className={cn("node-port", state.className, className)}
      data-kind={port.kind}
      id={handle}
      isConnectableEnd={state.isConnectableEnd}
      isConnectableStart={state.isConnectableStart}
      position={position}
      style={style}
      title={state.title}
      type={handleType}
    />
  );
}

export function FlowPortsRoot({ children }: { children: ReactNode }) {
  const updateNodeInternals = useUpdateNodeInternals();
  const ports: FlowPorts = { Port: CanvasPort, Position, updateNodeInternals };
  return <FlowPortsProvider value={ports}>{children}</FlowPortsProvider>;
}
