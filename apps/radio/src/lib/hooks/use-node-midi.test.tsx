import { afterEach, expect, spyOn, test } from "bun:test";

import { cleanup, renderHook } from "@testing-library/react";

import { installAnimationTestEnvironment } from "@/components/radio/dj/shared/animation-test-utils";
import { getMidiControl } from "@/lib/midi";
import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";
import { removeNodes, setEffectParams } from "@/lib/node-graph/graph-edits";
import { nodeGraphSchema } from "@/lib/node-graph/schema";
import type { NodeGraph } from "@/lib/node-graph/schema";

import { useNodeMidi } from "./use-node-midi";

const environment = installAnimationTestEnvironment();

afterEach(() => {
  cleanup();
  getMidiControl().cleanup();
  environment.restore();
});

const compressor = (id: string) => ({
  data: { effect: createNodeEffectConfig("Compressor", id) },
  id,
  position: { x: 0, y: 0 },
  type: "Compressor",
});

const nodesOnMidi = () => [
  ...new Set(
    getMidiControl()
      .getSnapshot()
      .actions.map(({ targetId }) => targetId.split(":"))
      .flatMap(([kind, nodeId]) => (kind === "node" ? [nodeId] : []))
  ),
];

test("MIDI follows what is in the patch, and a knob turn binds nothing anew", () => {
  const graph = nodeGraphSchema.parse({
    edges: [],
    nodes: [
      compressor("one"),
      compressor("two"),
      { id: "speakers", position: { x: 0, y: 0 }, type: "speakers" },
    ],
    version: 3,
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const binding = getMidiControl().bindActions();
  const update = spyOn(binding, "update");
  const bind = spyOn(getMidiControl(), "bindActions").mockReturnValue(binding);

  const nothingYet: { graph: NodeGraph | null } = { graph: null };
  const view = renderHook((props) => useNodeMidi(props.graph), {
    initialProps: nothingYet,
  });
  expect(nodesOnMidi()).toEqual([]);
  view.rerender({ graph });
  expect(nodesOnMidi()).toEqual(["one", "two"]);
  expect(update).toHaveBeenCalledTimes(2);

  const turned = setEffectParams(graph, "one", { enabled: false });
  view.rerender({ graph: turned });
  expect(update).toHaveBeenCalledTimes(2);

  view.rerender({ graph: removeNodes(turned, ["one"]) });
  expect(nodesOnMidi()).toEqual(["two"]);
  expect(update).toHaveBeenCalledTimes(3);

  view.unmount();
  expect(nodesOnMidi()).toEqual([]);
  bind.mockRestore();
});
