import { getBezierPath, Position } from "./flow-adapter";
import type { FlowEdgeProps } from "./flow-adapter";

/**
 * A cable's path and its middle. Between two ports on the same side, as on a
 * phone, it is a bow beside the nodes, the longer the wider, so that the
 * cables to one port lie inside each other.
 */
export function cablePath(
  cable: Pick<
    FlowEdgeProps,
    | "sourcePosition"
    | "sourceX"
    | "sourceY"
    | "targetPosition"
    | "targetX"
    | "targetY"
  >
): [path: string, middleX: number, middleY: number] {
  const { sourcePosition, sourceX, sourceY, targetX, targetY } = cable;
  if (sourcePosition !== cable.targetPosition) {
    const [path, middleX, middleY] = getBezierPath(cable);
    return [path, middleX, middleY];
  }
  const bow = Math.min(124, 28 + Math.abs(targetY - sourceY) * 0.17);
  const x =
    sourcePosition === Position.Left
      ? Math.min(sourceX, targetX) - bow
      : Math.max(sourceX, targetX) + bow;
  return [
    `M${sourceX},${sourceY} C${x},${sourceY} ${x},${targetY} ${targetX},${targetY}`,
    (sourceX + targetX + 6 * x) / 8,
    (sourceY + targetY) / 2,
  ];
}
