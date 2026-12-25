import { expect, test } from "bun:test";

import { cablePath } from "./cable-path";
import { getBezierPath, Position } from "./flow-adapter";

const cable = (
  sourcePosition: Position,
  targetPosition: Position,
  targetY: number
) => ({
  sourcePosition,
  sourceX: 240,
  sourceY: 0,
  targetPosition,
  targetX: 240,
  targetY,
});

test("between two ports on one side a cable bows out beside the nodes, the longer the wider", () => {
  const { Left, Right } = Position;
  const [, short] = cablePath(cable(Right, Right, 60));
  const [, long] = cablePath(cable(Right, Right, 360));
  expect(short).toBeGreaterThan(260);
  expect(long).toBeGreaterThan(short + 20);
  // It never leaves the room beside a column.
  expect(cablePath(cable(Right, Right, 5000))[1]).toBeLessThan(240 + 96);
  expect(cablePath(cable(Left, Left, 60))[1]).toBeLessThan(220);
});

test("any other cable stays as React Flow draws it", () => {
  const across = cable(Position.Right, Position.Left, 90);
  const [path, x, y] = getBezierPath(across);
  expect(cablePath(across)).toEqual([path, x, y]);
});
