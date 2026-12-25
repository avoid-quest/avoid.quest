import { describe, expect, mock, test } from "bun:test";

import { knobsOf } from "@avoid.quest/media/opendaw";

import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";
import { removeNodes, setEffectParams } from "@/lib/node-graph/graph-edits";
import { setModulatorParams } from "@/lib/node-graph/modulation-parameters";
import {
  commitNodeGraph,
  createNodeStore,
  undoNodeGraph,
} from "@/lib/node-graph/node-store";
import type { NodeStore } from "@/lib/node-graph/node-store";
import { addPaletteNode } from "@/lib/node-graph/palette";
import { nodeGraphSchema } from "@/lib/node-graph/schema";
import type { NodeGraph, NodeGraphInput } from "@/lib/node-graph/schema";
import { buildNodeGraphFromTemplate } from "@/lib/node-graph/templates";

import { createMidiControl } from "./midi-control.fixture";
import type {
  MidiBrowserAccess,
  MidiBrowserAdapter,
  MidiMappingPersistence,
  PersistedMidiControl,
} from "./midi-control.fixture";
import { createNodeMidiActions, nodeMidiSignature } from "./node-midi-actions";
import type { NodeMidiCommit } from "./node-midi-actions";
import type { MidiAction } from "./types";

const position = { x: 0, y: 0 };

/** Two Compressors, a Filter and a Station: only FX and strip have params. */
function buildGraph(): NodeGraph {
  return nodeGraphSchema.parse({
    edges: [],
    nodes: [
      {
        data: {
          radio: { id: "kexp", name: "KEXP", streamUrl: "https://k.test" },
        },
        id: "kexp",
        position,
        type: "station",
      },
      {
        data: { effect: createNodeEffectConfig("Compressor", "comp") },
        id: "comp",
        position,
        type: "Compressor",
      },
      { data: {}, id: "lp", position, type: "filter" },
      { data: {}, id: "x", position, type: "crossfade" },
      { id: "speakers", position, type: "speakers" },
      {
        data: { effect: createNodeEffectConfig("Compressor", "comp-2") },
        id: "comp-2",
        position,
        type: "Compressor",
      },
    ],
    version: 3,
    viewport: { x: 0, y: 0, zoom: 1 },
  } satisfies NodeGraphInput);
}

function storeCommit(store: NodeStore): NodeMidiCommit {
  return (update, history) => {
    commitNodeGraph(update, store, history);
  };
}

function effectOf(store: NodeStore, nodeId: string): Record<string, unknown> {
  const node = store.state.graph?.nodes.find((entry) => entry.id === nodeId);
  const data = node?.data as { effect: Record<string, unknown> } | undefined;
  return data?.effect ?? {};
}

class MemoryPersistence implements MidiMappingPersistence {
  value: PersistedMidiControl | null = null;

  read(): PersistedMidiControl | null {
    return this.value;
  }

  write(value: PersistedMidiControl): void {
    this.value = value;
  }
}

/** One input whose messages the test emits, and frames it flushes. */
class FakeBrowser implements MidiBrowserAdapter {
  private frame: (() => void) | null = null;
  private readonly listeners = new Set<(data: Uint8Array) => void>();
  private readonly access: MidiBrowserAccess = {
    inputs: () => [
      {
        device: {
          id: "input-1",
          manufacturer: "Test",
          name: "Test MIDI",
          state: "connected",
          type: "input",
        },
        subscribe: (listener) => {
          this.listeners.add(listener);
          return () => this.listeners.delete(listener);
        },
      },
    ],
    subscribeStateChange: () => () => undefined,
  };

  cancelFrame(): void {
    this.frame = null;
  }

  emit(data: number[]): void {
    for (const listener of this.listeners) {
      listener(Uint8Array.from(data));
    }
  }

  flushFrame(): void {
    const pending = this.frame;
    this.frame = null;
    pending?.();
  }

  isSupported(): boolean {
    return true;
  }

  /** Advance it past the 33 ms CC throttle between dispatches. */
  time = 1000;

  now(): number {
    return this.time;
  }

  requestAccess(): Promise<MidiBrowserAccess> {
    return Promise.resolve(this.access);
  }

  requestFrame(callback: () => void): number {
    this.frame = callback;
    return 1;
  }

  subscribePermission(): () => void {
    return () => undefined;
  }
}

async function connectedControl(staticActions: MidiAction[] = []) {
  const browser = new FakeBrowser();
  const control = createMidiControl({
    browser,
    persistence: new MemoryPersistence(),
    staticActions,
  });
  await control.connect();
  control.change({ enabled: true, type: "set-enabled" });
  return { browser, control };
}

describe("createNodeMidiActions", () => {
  test("groups each node's params under its title", () => {
    const store = createNodeStore(buildGraph());
    const actions = createNodeMidiActions(
      store.state.graph as NodeGraph,
      storeCommit(store)
    );
    const groups = new Map<string, string[]>();
    for (const action of actions) {
      groups.set(action.group, [
        ...(groups.get(action.group) ?? []),
        action.targetId,
      ]);
    }

    // The Station has no params; a second Compressor gets a number.
    expect([...groups.keys()]).toEqual([
      "Compressor",
      "Filter",
      "Crossfade",
      "Compressor 2",
    ]);
    expect(groups.get("Compressor")).toContain("node:comp:threshold");
    expect(groups.get("Compressor")).toContain("node:comp:enabled");
    expect(groups.get("Compressor")).toContain("node:comp:dryWet");
    expect(groups.get("Compressor 2")).toContain("node:comp-2:threshold");
    expect(groups.get("Filter")).toEqual(["node:lp:frequency", "node:lp:Q"]);
    expect(groups.get("Crossfade")).toEqual(["node:x:position"]);
    const threshold = actions.find(
      (action) => action.targetId === "node:comp:threshold"
    );
    expect(threshold?.label).toBe("Threshold");
    expect(threshold?.type).toBe("continuous");
  });

  test("a mapping saved on a Distortion node still moves drive and level", () => {
    const graph = nodeGraphSchema.parse({
      edges: [],
      nodes: [
        {
          data: { effect: createNodeEffectConfig("Waveshaper", "dist") },
          id: "dist",
          position,
          type: "Waveshaper",
        },
        { id: "speakers", position, type: "speakers" },
      ],
      version: 3,
    } satisfies NodeGraphInput);
    const store = createNodeStore(graph);
    const amount = createNodeMidiActions(graph, storeCommit(store)).find(
      ({ targetId }) => targetId === "node:dist:amount"
    );

    expect(amount?.retired).toBe(true);
    amount?.dispatch(1);
    expect(effectOf(store, "dist")).toMatchObject({ mix: 1 });
    expect(effectOf(store, "dist")["device.inputGain"]).toBeCloseTo(33.98, 2);
    expect(effectOf(store, "dist")["device.outputGain"]).toBeCloseTo(-16.99, 2);
  });

  test("a mapping saved while a knob had another name finds it on its node", () => {
    const graph = nodeGraphSchema.parse({
      edges: [],
      nodes: [
        {
          data: { effect: createNodeEffectConfig("Revamp", "eq") },
          id: "eq",
          position,
          type: "Revamp",
        },
        { id: "speakers", position, type: "speakers" },
      ],
      version: 3,
    } satisfies NodeGraphInput);
    expect(createNodeMidiActions(graph, () => undefined)).toContainEqual(
      expect.objectContaining({
        formerly: "node:eq:midBellGain",
        targetId: "node:eq:midBell.gain",
      })
    );
  });

  test("a dispatch commits the param, and the enable button toggles", () => {
    const store = createNodeStore(buildGraph());
    const actions = createNodeMidiActions(
      store.state.graph as NodeGraph,
      storeCommit(store)
    );
    const byTarget = new Map(actions.map((a) => [a.targetId, a]));

    byTarget.get("node:comp:threshold")?.dispatch(0.5);
    expect(effectOf(store, "comp").threshold).toBe(-30);
    expect(effectOf(store, "comp-2").threshold).not.toBe(-30);

    // Cutoff spreads by ratio, like its knob: halfway is the geometric mean.
    byTarget.get("node:x:position")?.dispatch(0.75);
    expect(
      store.state.graph?.nodes.find((node) => node.id === "x")?.data
    ).toEqual({ position: 0.75 });

    byTarget.get("node:lp:frequency")?.dispatch(0.5);
    const filter = store.state.graph?.nodes.find((node) => node.id === "lp");
    const data = filter?.data as { frequency: number } | undefined;
    expect(data?.frequency).toBeCloseTo(Math.sqrt(20 * 20_000), 6);

    const { enabled } = effectOf(store, "comp");
    byTarget.get("node:comp:enabled")?.dispatch(1);
    expect(effectOf(store, "comp").enabled).toBe(!enabled);
  });

  test("every knob reads back where it was put", () => {
    const graph = buildGraph();
    const store = createNodeStore(
      nodeGraphSchema.parse({
        ...graph,
        nodes: [
          ...graph.nodes,
          {
            data: {
              effect: createNodeEffectConfig("AudioEffectComposite", "split"),
            },
            id: "split",
            position,
            type: "AudioEffectComposite",
          },
          { data: {}, id: "lfo", position, type: "lfo" },
        ],
      })
    );
    const actions = createNodeMidiActions(
      store.state.graph as NodeGraph,
      storeCommit(store),
      () => store.state.graph
    );
    const targets = actions.map(({ targetId }) => targetId);
    expect(targets.some((id) => id.startsWith("node:split:chain:"))).toBe(true);
    expect(targets).toContain("node:lfo:tempo");
    for (const { dispatch, knob, targetId, type } of actions) {
      if (type === "continuous") {
        const read = () => knob?.mapping.x(knob.now() ?? Number.NaN);
        dispatch(0.3);
        const travel = read() ?? Number.NaN;
        // An LFO's are rounded to their step.
        expect([targetId, travel.toFixed(1)]).toEqual([targetId, "0.3"]);
        dispatch(travel);
        expect(read()).toBeCloseTo(travel, 9);
      }
    }
  });

  test("an FX frequency knob spreads by ratio, as its knob does", () => {
    const graph = buildGraph();
    const store = createNodeStore({
      ...graph,
      nodes: [
        ...graph.nodes,
        {
          data: { effect: createNodeEffectConfig("Revamp", "eq") },
          id: "eq",
          position,
          type: "Revamp",
        },
      ],
    });
    const actions = createNodeMidiActions(
      store.state.graph as NodeGraph,
      storeCommit(store)
    );
    const byTarget = new Map(actions.map((a) => [a.targetId, a]));

    byTarget.get("node:eq:midBell.frequency")?.dispatch(0.5);
    expect(effectOf(store, "eq")["midBell.frequency"]).toBeCloseTo(
      Math.sqrt(20 * 20_000),
      6
    );
    // Gain stays linear: three quarters of -24..24 dB.
    byTarget.get("node:eq:midBell.gain")?.dispatch(0.75);
    expect(effectOf(store, "eq")["midBell.gain"]).toBeCloseTo(12, 6);
  });

  test("a value past 0..1 from a mapping's transform stays in the param's range", () => {
    const store = createNodeStore(buildGraph());
    const actions = createNodeMidiActions(
      store.state.graph as NodeGraph,
      storeCommit(store)
    );
    const byTarget = new Map(actions.map((a) => [a.targetId, a]));
    const threshold = knobsOf("Compressor").find(
      (param) => param.key === "threshold"
    );

    byTarget.get("node:comp:threshold")?.dispatch(1.5);
    expect(effectOf(store, "comp").threshold).toBe(threshold?.max);
    byTarget.get("node:comp:outputGain")?.dispatch(-0.5);
    expect(effectOf(store, "comp").outputGain).toBe(0);
    byTarget.get("node:lp:frequency")?.dispatch(2);
    const filter = store.state.graph?.nodes.find((node) => node.id === "lp");
    expect((filter?.data as { frequency: number } | undefined)?.frequency).toBe(
      20_000
    );

    // The patch stays one the strict FX schema reads.
    expect(nodeGraphSchema.safeParse(store.state.graph).success).toBe(true);
  });

  test("Filter resonance spans the logarithmic 0.1–30 range", () => {
    const store = createNodeStore(buildGraph());
    const actions = createNodeMidiActions(
      store.state.graph as NodeGraph,
      storeCommit(store)
    );
    const resonance = actions.find((action) => action.targetId === "node:lp:Q");
    expect(resonance?.range).toEqual({ max: 30, min: 0.1, step: 0.01 });
    resonance?.dispatch(0.5);
    expect(
      store.state.graph?.nodes.find((node) => node.id === "lp")?.data
    ).toMatchObject({ Q: expect.closeTo(Math.sqrt(3), 6) });
    resonance?.dispatch(1);
    expect(
      store.state.graph?.nodes.find((node) => node.id === "lp")?.data
    ).toMatchObject({ Q: 30 });
  });

  test("MIDI hold range grows with envelope stages and survives storage parsing", () => {
    const graph = nodeGraphSchema.parse({
      edges: [],
      nodes: [
        { data: {}, id: "env", position, type: "multiEnvelope" },
        { id: "speakers", position, type: "speakers" },
      ],
      version: 3,
    });
    const points = Array.from({ length: 10 }, (_, index) => ({
      bend: 0,
      time: index / 9,
      value: index / 9,
    }));
    const extended = setModulatorParams(graph, "env", { points });
    expect(nodeMidiSignature(extended)).not.toBe(nodeMidiSignature(graph));
    const store = createNodeStore(extended);
    const hold = createNodeMidiActions(extended, storeCommit(store)).find(
      (action) => action.targetId === "node:env:sustainPoint"
    );
    expect(hold?.range).toEqual({ max: 8, min: -1, step: 1 });
    hold?.dispatch(1);
    expect(
      nodeGraphSchema.parse(store.state.graph).nodes[0]?.data
    ).toMatchObject({
      points,
      sustainPoint: 8,
    });
  });

  test("the signature follows the patch's shape, not its params", () => {
    const graph = buildGraph();
    const turned = setEffectParams(graph, "comp", { threshold: -12 } as never);

    expect(nodeMidiSignature(turned)).toBe(nodeMidiSignature(graph));
    expect(
      nodeMidiSignature({
        ...graph,
        nodes: graph.nodes.filter((node) => node.id !== "comp-2"),
      })
    ).not.toBe(nodeMidiSignature(graph));
  });
});

describe("node MIDI through the MIDI control", () => {
  test("a deleted node's learned CC stays dormant for a new instance and follows Undo", async () => {
    const entry = {
      id: "Compressor",
      kind: "node",
      name: "Compressor",
      section: "fx",
      type: "Compressor",
    } as const;
    const original = addPaletteNode(buildNodeGraphFromTemplate("blank"), entry);
    const originalId = original.nodeId as string;
    const store = createNodeStore(original.graph);
    const { browser, control } = await connectedControl();
    const binding = control.bindActions();
    const updateActions = () =>
      binding.update(
        createNodeMidiActions(
          store.state.graph as NodeGraph,
          storeCommit(store)
        )
      );
    updateActions();
    control.activateNode();
    const targetId = `node:${originalId}:threshold` as const;
    control.change({ targetId, type: "start-learn" });
    browser.emit([0xb0, 21, 64]);

    commitNodeGraph(
      (graph) => removeNodes(graph, [originalId]),
      store,
      "snapshot"
    );
    updateActions();
    let addedId = "";
    commitNodeGraph(
      (graph) => {
        const added = addPaletteNode(graph, entry);
        addedId = added.nodeId as string;
        return added.graph;
      },
      store,
      "snapshot"
    );
    updateActions();
    const newThreshold = effectOf(store, addedId).threshold;
    browser.emit([0xb0, 21, 127]);
    browser.flushFrame();
    expect(effectOf(store, addedId).threshold).toBe(newThreshold);
    expect(addedId).not.toBe(originalId);
    expect(control.getSnapshot().mappingsByTarget.has(targetId)).toBe(true);

    expect(undoNodeGraph(store)).toBe(true);
    expect(undoNodeGraph(store)).toBe(true);
    updateActions();
    browser.time += 100;
    browser.emit([0xb0, 21, 127]);
    browser.flushFrame();
    expect(effectOf(store, originalId).threshold).toBe(0);
    binding.dispose();
  });

  test("node params list as a group named after the node title", async () => {
    const store = createNodeStore(buildGraph());
    const { control } = await connectedControl();
    const binding = control.bindActions();
    binding.update(
      createNodeMidiActions(store.state.graph as NodeGraph, storeCommit(store))
    );

    const listed = control
      .getSnapshot()
      .actions.filter((action) => action.group === "Compressor");
    expect(listed.map((action) => action.targetId)).toContain(
      "node:comp:threshold"
    );

    binding.dispose();
    expect(
      control
        .getSnapshot()
        .actions.some((action) => action.group === "Compressor")
    ).toBe(false);
  });

  test("a learned mapping drives the param while Node mode is up", async () => {
    const store = createNodeStore(buildGraph());
    const { browser, control } = await connectedControl();
    const binding = control.bindActions();
    binding.update(
      createNodeMidiActions(store.state.graph as NodeGraph, storeCommit(store))
    );

    control.change({ targetId: "node:comp:threshold", type: "start-learn" });
    browser.emit([0xb0, 21, 64]);
    expect(
      control.getSnapshot().mappingsByTarget.get("node:comp:threshold")
    ).toMatchObject({ channel: 0, control: 21, type: "cc" });

    // Outside Node mode the mapping holds still.
    browser.emit([0xb0, 21, 127]);
    browser.flushFrame();
    expect(effectOf(store, "comp").threshold).not.toBe(0);

    const deactivate = control.activateNode();
    browser.emit([0xb0, 21, 127]);
    browser.flushFrame();
    expect(effectOf(store, "comp").threshold).toBe(0);

    deactivate();
    browser.emit([0xb0, 21, 0]);
    browser.flushFrame();
    expect(effectOf(store, "comp").threshold).toBe(0);
  });

  test("DJ targets stay silent in Node mode", async () => {
    const volume = mock((_value: number) => undefined);
    const { browser, control } = await connectedControl([
      {
        dispatch: volume,
        group: "deck-a",
        label: "Volume",
        targetId: "deck-a:volume",
        type: "continuous",
      },
    ]);
    control.change({ targetId: "deck-a:volume", type: "start-learn" });
    browser.emit([0xb0, 7, 0]);

    control.activateNode();
    browser.emit([0xb0, 7, 127]);
    browser.flushFrame();
    expect(volume).not.toHaveBeenCalled();

    control.activateDj();
    browser.emit([0xb0, 7, 127]);
    browser.flushFrame();
    expect(volume).toHaveBeenCalledWith(1);
  });

  test("one knob can drive a DJ control and a node param, each in its mode", async () => {
    const volume = mock((_value: number) => undefined);
    const store = createNodeStore(buildGraph());
    const { browser, control } = await connectedControl([
      {
        dispatch: volume,
        group: "deck-a",
        label: "Volume",
        targetId: "deck-a:volume",
        type: "continuous",
      },
    ]);
    const binding = control.bindActions();
    binding.update(
      createNodeMidiActions(store.state.graph as NodeGraph, storeCommit(store))
    );
    control.change({ targetId: "deck-a:volume", type: "start-learn" });
    browser.emit([0xb0, 7, 30]);
    control.change({ targetId: "node:comp:threshold", type: "start-learn" });
    browser.emit([0xb0, 7, 30]);

    // Learning it for the node param left the DJ mapping in place.
    const deactivateDj = control.activateDj();
    browser.emit([0xb0, 7, 127]);
    browser.flushFrame();
    expect(volume).toHaveBeenCalledWith(1);
    expect(effectOf(store, "comp").threshold).not.toBe(0);
    deactivateDj();

    volume.mockClear();
    browser.time += 100;
    control.activateNode();
    browser.emit([0xb0, 7, 127]);
    browser.flushFrame();
    expect(effectOf(store, "comp").threshold).toBe(0);
    expect(volume).not.toHaveBeenCalled();
  });

  test("learning a knob for a second node param takes it off the first", async () => {
    const { browser, control } = await connectedControl();
    control.change({ targetId: "node:comp:threshold", type: "start-learn" });
    browser.emit([0xb0, 7, 30]);
    control.change({ targetId: "node:comp-2:threshold", type: "start-learn" });
    browser.emit([0xb0, 7, 30]);

    const { mappingsByTarget } = control.getSnapshot();
    expect(mappingsByTarget.has("node:comp:threshold")).toBe(false);
    expect(mappingsByTarget.get("node:comp-2:threshold")).toMatchObject({
      control: 7,
    });

    // Removing the newer mapping leaves the knob unmapped.
    control.change({
      targetId: "node:comp-2:threshold",
      type: "remove-mapping",
    });
    expect(control.getSnapshot().mappings).toEqual([]);
  });

  test("loading a DJ preset keeps learned node params", async () => {
    const { browser, control } = await connectedControl();
    control.change({ targetId: "node:comp:threshold", type: "start-learn" });
    browser.emit([0xb0, 21, 30]);

    control.change({ presetId: "generic-2-deck", type: "load-preset" });

    const { activePresetId, mappingsByTarget } = control.getSnapshot();
    expect(activePresetId).toBe("generic-2-deck");
    expect(mappingsByTarget.get("node:comp:threshold")).toMatchObject({
      control: 21,
    });
    expect(mappingsByTarget.has("deck-a:volume")).toBe(true);
  });
});
