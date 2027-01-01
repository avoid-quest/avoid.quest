import { afterAll, afterEach, expect, spyOn, test } from "bun:test";

import { standIn } from "@/lib/test-values";

import { compiledPlan } from "./compiled-plan";
import { nodeGraphSchema } from "./schema";
import {
  forgetLocalFileUrls,
  keepLocalFileUrl,
  localFileRadio,
} from "./sources";
import { buildNodeGraphFromTemplate } from "./templates";

const compiler = await import("./compile");

const compileSpy = spyOn(compiler, "compile");
afterEach(() => compileSpy.mockClear());
afterAll(() => compileSpy.mockRestore());

test("playback, canvas and Rack share one compile for an immutable patch", () => {
  const graph = buildNodeGraphFromTemplate("starter");
  const plan = compiledPlan(graph);
  expect(compiledPlan(graph)).toBe(plan);
  expect(compileSpy).toHaveBeenCalledTimes(1);
});

test("an edit and every release get their own plan", () => {
  const graph = buildNodeGraphFromTemplate("starter");
  const base = compiledPlan(graph);
  expect(compiledPlan({ ...graph })).toBe(base);
  expect(
    compiledPlan(
      standIn<typeof graph>({
        ...graph,
        nodes: graph.nodes.map((node) => ({ ...node, data: { ...node.data } })),
      })
    )
  ).not.toBe(base);
  expect(compiledPlan(graph, { release: "v2" })).not.toBe(base);
  expect(compiledPlan(graph, { release: "v1" })).not.toBe(base);
  expect(compiledPlan(graph)).toBe(base);
});

test("position, viewport, pinning and cable colour share audio work; parameters do not", () => {
  const graph = buildNodeGraphFromTemplate("starter");
  const base = compiledPlan(graph);
  const moved = {
    ...graph,
    edges: graph.edges.map((edge) => ({ ...edge, color: "red" })),
    nodes: graph.nodes.map((node) => ({
      ...node,
      pinned: true,
      position: { x: 40, y: 30 },
    })),
    viewport: { x: 12, y: 24, zoom: 0.5 },
  };
  expect(compiledPlan(moved)).toBe(base);
  expect(compileSpy).toHaveBeenCalledTimes(1);
  expect(
    compiledPlan({
      ...moved,
      edges: moved.edges.map((edge) => ({ ...edge, gain: 0.4 })),
    })
  ).not.toBe(base);
  expect(compileSpy).toHaveBeenCalledTimes(2);
});

test("local-file availability invalidates even an unchanged graph", () => {
  const radio = localFileRadio("local", {
    displayName: "File",
    duration: 1,
    fileName: "file.wav",
    fileSize: 32,
    mimeType: "audio/wav",
    objectUrl: "blob:compiled-plan-test",
  });
  const graph = nodeGraphSchema.parse({
    ...buildNodeGraphFromTemplate("blank"),
    nodes: [
      ...buildNodeGraphFromTemplate("blank").nodes,
      { data: { radio }, id: "local", position: { x: 0, y: 0 }, type: "file" },
    ],
  });
  const unavailable = compiledPlan(graph);
  expect(unavailable.lanes.has("local")).toBe(false);
  keepLocalFileUrl(radio.streamUrl);
  try {
    const available = compiledPlan(graph);
    expect(available).not.toBe(unavailable);
    expect(available.lanes.has("local")).toBe(true);
  } finally {
    forgetLocalFileUrls();
  }
  expect(compiledPlan(graph).lanes.has("local")).toBe(false);
});
