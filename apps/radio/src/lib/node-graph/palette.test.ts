import { describe, expect, spyOn, test } from "bun:test";

import {
  isContainerType,
  isEffectContainer,
  OPENDAW_EFFECTS,
} from "@avoid.quest/media/opendaw";

import type { Radio } from "@/lib/audio/playback/types";

import { createNodeEffectConfig } from "./catalogue";
import { MODULATION_NODE_TYPES } from "./modulation-schema";
import { commitNodeGraph, createNodeStore, undoNodeGraph } from "./node-store";
import {
  addPaletteNode,
  autoConnection,
  connectableHandles,
  connectPorts,
  createPaletteNode,
  dropOnNode,
  dropRefusal,
  PALETTE_TEMPLATES,
  paletteEntries,
  portKey,
  resetEffect,
  rewireTargets,
  templatePatch,
} from "./palette";
import type { PaletteFrom, PaletteNodeEntry } from "./palette";
import { nodeGraphSchema } from "./schema";
import {
  AUDIO_IN_HANDLE,
  AUDIO_OUT_HANDLE,
  buildNodeGraphFromTemplate,
  SPEAKERS_NODE_ID,
} from "./templates";
import { validate } from "./validate";

function radio(id: string, extra: Partial<Radio> = {}): Radio {
  return {
    enabled: true,
    id,
    name: `Station ${id}`,
    streamUrl: `https://radio.example/${id}.mp3`,
    ...extra,
  };
}

const patch = buildNodeGraphFromTemplate("start-from-multiple", {
  saved: [radio("a"), radio("b")],
});

const fromSpeakers: PaletteFrom = {
  handle: AUDIO_IN_HANDLE,
  node: SPEAKERS_NODE_ID,
  type: "target",
};

const emptyStation: PaletteNodeEntry = {
  id: "station",
  kind: "node",
  name: "Station",
  section: "sources",
  type: "station",
};

describe("paletteEntries", () => {
  test("offers all twelve modulators", () => {
    expect(
      paletteEntries(patch)
        .filter((entry) => entry.section === "modulators")
        .map((entry) => entry.id)
        .toSorted()
    ).toEqual(MODULATION_NODE_TYPES.toSorted());
  });
  test("offers Stations, saved stations and templates, not a second Speakers", () => {
    const entries = paletteEntries(patch, {
      displayCapture: true,
      radios: [radio("c"), radio("d", { enabled: false })],
    });

    expect(
      entries
        .filter(
          (entry) => entry.section !== "fx" && entry.section !== "modulators"
        )
        .map((entry) => `${entry.section}:${entry.name}`)
    ).toEqual([
      "sources:Station",
      "sources:Track",
      "sources:YouTube",
      "sources:SoundCloud",
      "sources:Bandcamp",
      "sources:Mixcloud",
      "sources:Radio shows",
      "sources:File",
      "sources:Audio input",
      "sources:Browser tab audio",
      "sources:Station c",
      "routing:Split",
      "routing:Stereo Split",
      "routing:Mid/Side Split",
      "routing:Band Split",
      "routing:Merge",
      "routing:Crossfade",
      "templates:Starter",
      "templates:All my stations",
      "templates:Duck",
      "templates:Blank",
    ]);
  });

  test("offers the native strip, then every shipped effect but Werkstatt and the splits", () => {
    const fx = paletteEntries(patch).filter((entry) => entry.section === "fx");

    expect(fx.map((entry) => entry.id)).toEqual([
      "filter",
      "pan",
      "gain",
      ...OPENDAW_EFFECTS.map(({ type }) => type).filter(
        (type) => type !== "Werkstatt" && !isContainerType(type)
      ),
    ]);
    expect(fx.map((entry) => entry.name)).toContain("Dattorro Reverb");
  });

  test("lists a station saved from the session once", () => {
    const entries = paletteEntries(patch, { radios: [radio("c"), radio("c")] });

    expect(entries.filter((entry) => entry.id === "station:c")).toHaveLength(1);
  });

  test("offers Speakers to a patch without one", () => {
    const entries = paletteEntries({ ...patch, edges: [], nodes: [] });

    expect(entries.some((entry) => entry.id === "speakers")).toBe(true);
  });

  test("a cable from an input offers only nodes that can feed it", () => {
    const entries = paletteEntries(patch, {
      displayCapture: true,
      from: fromSpeakers,
      radios: [radio("c")],
    });

    expect(
      entries
        .filter((entry) => entry.section !== "fx")
        .map((entry) => entry.name)
    ).toEqual([
      "Station",
      "Track",
      "YouTube",
      "SoundCloud",
      "Bandcamp",
      "Mixcloud",
      "Radio shows",
      "File",
      "Audio input",
      "Browser tab audio",
      "Station c",
      "Split",
      "Stereo Split",
      "Mid/Side Split",
      "Band Split",
      "Merge",
      "Crossfade",
    ]);
    expect(entries.some((entry) => entry.id === "Compressor")).toBe(true);
    expect(entries.some((entry) => entry.section === "templates")).toBe(false);
  });

  test("a cable from an output offers only what takes audio: FX and routing", () => {
    const entries = paletteEntries(patch, {
      from: { handle: AUDIO_OUT_HANDLE, node: "src-a", type: "source" },
    });

    expect(entries.length).toBeGreaterThan(0);
    expect(
      entries.every(
        (entry) =>
          entry.section === "fx" ||
          entry.section === "routing" ||
          (entry.kind === "node" && entry.type === "follower")
      )
    ).toBe(true);
  });

  test("a new Split names its chains as the canvas names its branches", () => {
    const { graph, nodeId } = addPaletteNode(patch, {
      id: "AudioEffectComposite",
      kind: "node",
      name: "Split",
      section: "routing",
      type: "AudioEffectComposite",
    });
    const node = graph.nodes.find((entry) => entry.id === nodeId);

    expect(
      node?.type === "AudioEffectComposite" &&
        node.data.effect.type === "AudioEffectComposite"
        ? node.data.effect.chains.map((chain) => chain.name)
        : null
    ).toEqual(["Branch 1", "Branch 2"]);
  });

  test("a new Band Split starts with three bands", () => {
    const { graph, nodeId } = addPaletteNode(patch, {
      id: "FrequencySplit",
      kind: "node",
      name: "Band Split",
      section: "routing",
      type: "FrequencySplit",
    });
    const node = graph.nodes.find((entry) => entry.id === nodeId);

    expect(node?.type).toBe("FrequencySplit");
    expect(
      node?.type === "FrequencySplit" &&
        node.data.effect.type === "FrequencySplit"
        ? node.data.effect.crossoverFrequencies
        : null
    ).toEqual([250, 2500]);
  });
});

describe("paletteEntries: audio inputs and output devices", () => {
  const devices = {
    inputs: [
      { deviceId: "mic", label: "Desk mic" },
      { deviceId: "line", label: "Line in" },
    ],
    outputs: [
      { deviceId: "default", label: "Default - Speakers" },
      { deviceId: "usb", label: "USB interface" },
      { deviceId: "hdmi", label: "Monitor" },
    ],
  };

  function names(
    entries: ReturnType<typeof paletteEntries>,
    section: string
  ): string[] {
    return entries
      .filter((entry) => entry.section === section)
      .map((entry) => entry.name);
  }

  test("Sources list Audio input and one entry per input, set to it", () => {
    const entries = paletteEntries(patch, { devices, displayCapture: true });

    expect(names(entries, "sources")).toEqual([
      "Station",
      "Track",
      "YouTube",
      "SoundCloud",
      "Bandcamp",
      "Mixcloud",
      "Radio shows",
      "File",
      "Audio input",
      "Desk mic",
      "Line in",
      "Browser tab audio",
    ]);
    expect(entries.find((entry) => entry.id === "deviceIn:line")).toMatchObject(
      { device: { deviceId: "line", label: "Line in" }, type: "deviceIn" }
    );
  });

  test("a browser that can't share its audio is offered no shared-audio source", () => {
    const entries = paletteEntries(patch, { devices, displayCapture: false });

    expect(names(entries, "sources")).toEqual([
      "Station",
      "Track",
      "YouTube",
      "SoundCloud",
      "Bandcamp",
      "Mixcloud",
      "Radio shows",
      "File",
      "Audio input",
      "Desk mic",
      "Line in",
    ]);
    expect(entries.some((entry) => entry.id.startsWith("capture:"))).toBe(
      false
    );
  });

  test("Outputs list Speakers and one Output device per output, not the main one", () => {
    const entries = paletteEntries(
      { ...patch, edges: [], nodes: [] },
      { devices, sinkSelection: true }
    );

    expect(names(entries, "outputs")).toEqual([
      "Speakers",
      "USB interface",
      "Monitor",
    ]);
  });

  test("with no output listed yet, one Output device to set up", () => {
    const entries = paletteEntries(patch, { sinkSelection: true });

    expect(names(entries, "outputs")).toEqual(["Output device"]);
  });

  test("with only the main output listed, one Output device to set up", () => {
    const entries = paletteEntries(patch, {
      devices: {
        inputs: [],
        outputs: [{ deviceId: "default", label: "Default - Speakers" }],
      },
      sinkSelection: true,
    });

    expect(names(entries, "outputs")).toEqual(["Output device"]);
  });

  test("a browser that can't choose an output is offered no Output device", () => {
    const entries = paletteEntries(patch, { devices, sinkSelection: false });

    expect(entries.some((entry) => entry.id.startsWith("deviceOut"))).toBe(
      false
    );
  });

  test("an output device remains available for another independent output node", () => {
    const added = addPaletteNode(patch, {
      device: { deviceId: "usb", label: "USB interface" },
      id: "deviceOut:usb",
      kind: "node",
      name: "USB interface",
      section: "outputs",
      type: "deviceOut",
    });

    expect(
      names(
        paletteEntries(added.graph, { devices, sinkSelection: true }),
        "outputs"
      )
    ).toEqual(["USB interface", "Monitor"]);
  });

  test("an Audio input comes set to its device, with only an audio out, and no cable", () => {
    const { graph, nodeId } = addPaletteNode(patch, {
      device: { deviceId: "mic", label: "Desk mic" },
      id: "deviceIn:mic",
      kind: "node",
      name: "Desk mic",
      section: "sources",
      type: "deviceIn",
    });

    const node = graph.nodes.find((entry) => entry.id === nodeId);
    expect(node).toMatchObject({
      data: {
        channelSelection: { left: 0, right: 1 },
        deviceId: "mic",
        deviceLabel: "Desk mic",
        echoCancellation: false,
        muted: false,
        volume: 1,
      },
      type: "deviceIn",
    });
    // A mic into speakers can howl: the cable is the user's to make.
    expect(graph.edges).toEqual(patch.edges);
    expect(validate(graph)).toEqual([]);
  });

  test("an Audio input can feed a cable dropped from Speakers' input", () => {
    const entries = paletteEntries(patch, { devices, from: fromSpeakers });

    expect(names(entries, "sources")).toContain("Desk mic");
  });
});

describe("templates", () => {
  test("lists Starter, All my stations, Duck and Blank in that order", () => {
    expect(
      PALETTE_TEMPLATES.map((entry) => [entry.name, entry.template])
    ).toEqual([
      ["Starter", "starter"],
      ["All my stations", "start-from-multiple"],
      ["Duck", "duck"],
      ["Blank", "blank"],
    ]);
  });

  test("each replaces the patch as one undo step", () => {
    for (const { template } of PALETTE_TEMPLATES) {
      const before = { ...patch, viewport: { x: 12, y: 34, zoom: 0.8 } };
      const store = createNodeStore(before);

      commitNodeGraph(
        (current) => templatePatch(current, template, { saved: [radio("a")] }),
        store,
        "snapshot"
      );

      expect(store.state.graph).toEqual({
        ...buildNodeGraphFromTemplate(template, { saved: [radio("a")] }),
        viewport: before.viewport,
      });
      expect(store.state.history.past).toHaveLength(1);
      expect(undoNodeGraph(store)).toBe(true);
      expect(store.state.graph).toEqual(before);
    }
  });

  test("a station already in the patch keeps its level", () => {
    const quiet = {
      ...patch,
      nodes: patch.nodes.map((node) =>
        node.id === "src-a" && node.type === "station"
          ? { ...node, data: { ...node.data, muted: true, volume: 0.3 } }
          : node
      ),
    };

    const next = templatePatch(quiet, "start-from-multiple", {
      saved: [radio("a"), radio("c")],
    });

    expect(next.nodes.find((node) => node.id === "src-a")?.data).toMatchObject({
      muted: true,
      volume: 0.3,
    });
    expect(next.nodes.find((node) => node.id === "src-c")?.data).toMatchObject({
      muted: false,
      volume: 1,
    });
  });
});

describe("addPaletteNode", () => {
  test("a Station picked without a cable is wired to Speakers", () => {
    const { graph, nodeId } = addPaletteNode(patch, {
      ...emptyStation,
      id: "station:c",
      name: "Station c",
      radio: radio("c"),
    });

    expect(nodeId).toStartWith("station-");
    expect(graph.edges.at(-1)).toMatchObject({
      source: nodeId,
      target: SPEAKERS_NODE_ID,
    });
    expect(validate(graph)).toEqual([]);
  });

  test("a cable dropped on empty space is wired into the new node", () => {
    const { graph, nodeId } = addPaletteNode(patch, emptyStation, {
      from: fromSpeakers,
      position: { x: -300, y: 400 },
    });

    const added = graph.nodes.find((node) => node.id === nodeId);
    expect(added).toMatchObject({
      data: { radio: null },
      position: { x: -300, y: 400 },
      type: "station",
    });
    expect(graph.edges.filter((edge) => edge.source === nodeId)).toEqual([
      expect.objectContaining({
        sourceHandle: AUDIO_OUT_HANDLE,
        target: SPEAKERS_NODE_ID,
        targetHandle: AUDIO_IN_HANDLE,
      }),
    ]);
  });

  test("a dropped source connects to branches that meet at an output", () => {
    const blank = buildNodeGraphFromTemplate("blank", {});
    const delay = (id: string) =>
      createPaletteNode("Delay", id, { x: 0, y: 0 }, null, null);
    const cable = (source: string, target: string) => ({
      gain: 1,
      id: `${source}->${target}`,
      muted: false,
      source,
      sourceHandle: AUDIO_OUT_HANDLE,
      target,
      targetHandle: AUDIO_IN_HANDLE,
    });
    // Branches with no source yet: nothing to join until one comes in.
    const fanOut = {
      ...blank,
      edges: [
        cable("x", "y"),
        cable("x", "z"),
        cable("y", SPEAKERS_NODE_ID),
        cable("z", SPEAKERS_NODE_ID),
      ],
      nodes: [
        ...blank.nodes,
        ...["x", "y", "z"].flatMap((id) => delay(id) ?? []),
      ],
    };

    const { graph, nodeId } = addPaletteNode(
      fanOut,
      { ...emptyStation, radio: radio("c") },
      { from: { handle: AUDIO_IN_HANDLE, node: "x", type: "target" } }
    );

    expect(graph.nodes.some((node) => node.id === nodeId)).toBe(true);
    expect(graph.edges).toHaveLength(fanOut.edges.length + 1);
    expect(graph.edges.at(-1)).toMatchObject({ source: nodeId, target: "x" });
  });
});

describe("addPaletteNode: large patches", () => {
  const full = buildNodeGraphFromTemplate("start-from-multiple", {
    saved: Array.from({ length: 24 }, (_, index) => radio(String(index))),
  });

  test("adds a 25th source, with or without a dropped cable", () => {
    for (const options of [{}, { from: fromSpeakers }]) {
      const { graph, nodeId, message } = addPaletteNode(
        full,
        emptyStation,
        options
      );
      expect(nodeId).not.toBeNull();
      expect(message).toBeUndefined();
      expect(
        graph.nodes.filter((node) => node.type === "station")
      ).toHaveLength(25);
      expect(
        graph.edges.some(
          (edge) => edge.source === nodeId && edge.target === SPEAKERS_NODE_ID
        )
      ).toBe(true);
      expect(validate(graph)).toEqual([]);
    }
  });

  test("a Station connects with a 65th cable", () => {
    const stations = buildNodeGraphFromTemplate("start-from-multiple", {
      saved: Array.from({ length: 16 }, (_, index) => radio(String(index))),
    });
    let graph = stations;
    for (const deviceId of ["one", "two", "three"]) {
      const output = addPaletteNode(graph, {
        device: { deviceId, label: deviceId },
        id: `deviceOut:${deviceId}`,
        kind: "node",
        name: deviceId,
        section: "outputs",
        type: "deviceOut",
      });
      ({ graph } = output);
      for (const station of stations.nodes.filter(
        (node) => node.type === "station"
      )) {
        graph = {
          ...graph,
          edges: [
            ...graph.edges,
            {
              gain: 1,
              id: `${station.id}->${output.nodeId}`,
              muted: false,
              source: station.id,
              sourceHandle: AUDIO_OUT_HANDLE,
              target: output.nodeId ?? "",
              targetHandle: AUDIO_IN_HANDLE,
            },
          ],
        };
      }
    }
    expect(graph.edges).toHaveLength(64);
    expect(validate(graph)).toEqual([]);

    const { graph: added, nodeId } = addPaletteNode(graph, emptyStation);

    expect(added.nodes.some((node) => node.id === nodeId)).toBe(true);
    expect(added.edges).toHaveLength(65);
    expect(added.edges.at(-1)).toMatchObject({
      source: nodeId,
      target: SPEAKERS_NODE_ID,
    });
    expect(validate(added)).toEqual([]);
  });
});

describe("addPaletteNode FX", () => {
  test("an effect comes on, with the node id as its effect id", () => {
    const { graph, nodeId } = addPaletteNode(
      patch,
      {
        id: "Compressor",
        kind: "node",
        name: "Compressor",
        section: "fx",
        type: "Compressor",
      },
      { position: { x: 240, y: 0 } }
    );

    expect(nodeId).toStartWith("Compressor-");
    expect(graph.nodes.find((node) => node.id === nodeId)).toMatchObject({
      data: { effect: { enabled: true, id: nodeId, type: "Compressor" } },
      position: { x: 240, y: 0 },
      type: "Compressor",
    });
    // Unwired until it is cabled in.
    expect(graph.edges).toEqual(patch.edges);
  });

  test("a native strip node takes its defaults, wired into a dropped cable", () => {
    const { graph, nodeId } = addPaletteNode(
      patch,
      { id: "pan", kind: "node", name: "Pan", section: "fx", type: "pan" },
      { from: fromSpeakers }
    );

    expect(graph.nodes.find((node) => node.id === nodeId)).toMatchObject({
      data: { pan: 0 },
      type: "pan",
    });
    expect(graph.edges.at(-1)).toMatchObject({
      source: nodeId,
      target: SPEAKERS_NODE_ID,
    });
  });
});

describe("autoConnection", () => {
  test("a cable dropped on a node connects its one fitting port", () => {
    const loose = { ...patch, edges: [] };

    expect(
      autoConnection(
        loose,
        { handle: AUDIO_OUT_HANDLE, node: "src-a", type: "source" },
        SPEAKERS_NODE_ID
      )
    ).toEqual({
      source: "src-a",
      sourceHandle: AUDIO_OUT_HANDLE,
      target: SPEAKERS_NODE_ID,
      targetHandle: AUDIO_IN_HANDLE,
    });
  });

  test("nothing connects when no port fits", () => {
    expect(
      autoConnection(
        patch,
        { handle: AUDIO_OUT_HANDLE, node: "src-a", type: "source" },
        "src-b"
      )
    ).toBeNull();
    // Already wired: a second cable would duplicate it.
    expect(
      autoConnection(
        patch,
        { handle: AUDIO_OUT_HANDLE, node: "src-a", type: "source" },
        SPEAKERS_NODE_ID
      )
    ).toBeNull();
  });
});

describe("dropRefusal", () => {
  const mix = createPaletteNode("merge", "mix", { x: 400, y: 0 });
  if (!mix) {
    throw new Error("Expected a Merge");
  }
  const merged = {
    ...patch,
    edges: [
      ...patch.edges.filter((edge) => edge.source !== "src-a"),
      { ...patch.edges[0], id: "a-mix", source: "src-a", target: "mix" },
      {
        ...patch.edges[0],
        id: "mix-out",
        source: "mix",
        target: SPEAKERS_NODE_ID,
      },
    ],
    nodes: [...patch.nodes, mix],
  } as typeof patch;
  const fromB: PaletteFrom = {
    handle: AUDIO_OUT_HANDLE,
    node: "src-b",
    type: "source",
  };

  test("a second station dropped on a Merge connects", () => {
    expect(validate(merged)).toEqual([]);
    expect(autoConnection(merged, fromB, "mix")).toEqual({
      source: "src-b",
      sourceHandle: AUDIO_OUT_HANDLE,
      target: "mix",
      targetHandle: AUDIO_IN_HANDLE,
    });
    expect(dropRefusal(merged, fromB, "mix")).toBeNull();
  });

  test("says nothing when a port would take the cable", () => {
    const loose = { ...patch, edges: [] };
    expect(dropRefusal(loose, fromB, SPEAKERS_NODE_ID)).toBeNull();
    expect(dropRefusal(merged, fromB, "src-b")).toBeNull();
  });

  describe("key cables", () => {
    // KEXP → Compressor (keyed by Radio 4) → Gate → Speakers, plus a
    // loose FIP and a Crusher in no lane.
    const duck = buildNodeGraphFromTemplate("duck", {
      saved: [
        radio("kexp", { name: "KEXP", order: 0 }),
        radio("r4", { name: "BBC Radio 4", order: 1 }),
      ],
    });
    const fip = createPaletteNode(
      "station",
      "src-fip",
      { x: 0, y: 400 },
      radio("fip", { name: "FIP" })
    );
    const gate = createPaletteNode("Gate", "gate", { x: 600, y: 0 });
    const crusher = createPaletteNode("Crusher", "Crusher", { x: 600, y: 200 });
    if (!(fip && gate && crusher)) {
      throw new Error("Expected a Station, a Gate and a Crusher");
    }
    const keyed = {
      ...duck,
      edges: [
        ...duck.edges.filter((edge) => edge.id !== "duck->speakers"),
        { ...patch.edges[0], id: "duck->gate", source: "duck", target: "gate" },
        {
          ...patch.edges[0],
          id: "gate->speakers",
          source: "gate",
          target: SPEAKERS_NODE_ID,
        },
      ],
      nodes: [...duck.nodes, fip, gate, crusher],
    } as typeof duck;

    test("a station dropped on an occupied FX input connects", () => {
      expect(validate(keyed)).toEqual([]);
      const fromFip: PaletteFrom = {
        handle: AUDIO_OUT_HANDLE,
        node: "src-fip",
        type: "source",
      };
      expect(autoConnection(keyed, fromFip, "gate")).toEqual({
        source: "src-fip",
        sourceHandle: AUDIO_OUT_HANDLE,
        target: "gate",
        targetHandle: AUDIO_IN_HANDLE,
      });
      expect(dropRefusal(keyed, fromFip, "gate")).toBeNull();
    });

    test("a key can connect from a loose effect", () => {
      const unkeyed = {
        ...keyed,
        edges: keyed.edges.filter(
          (edge) => edge.targetHandle !== "in:sidechain:key"
        ),
      };
      const fromKey: PaletteFrom = {
        handle: "in:sidechain:key",
        node: "duck",
        type: "target",
      };
      expect(autoConnection(unkeyed, fromKey, "Crusher")).toEqual({
        source: "Crusher",
        sourceHandle: AUDIO_OUT_HANDLE,
        target: "duck",
        targetHandle: "in:sidechain:key",
      });
      expect(dropRefusal(unkeyed, fromKey, "src-fip")).toBeNull();
    });
  });
});

describe("dropOnNode", () => {
  const fromB: PaletteFrom = {
    handle: AUDIO_OUT_HANDLE,
    node: "src-b",
    type: "source",
  };
  const comp = createPaletteNode("Compressor", "comp", { x: 400, y: 0 });
  if (!comp) {
    throw new Error("Expected a Compressor");
  }
  const loose = { ...patch, nodes: [...patch.nodes, comp] } as typeof patch;

  test("a key let go on a Compressor's key input keys it; on the body, it plays through", () => {
    expect(dropOnNode(loose, fromB, "comp", "in:sidechain:key")).toEqual({
      connect: {
        source: "src-b",
        sourceHandle: AUDIO_OUT_HANDLE,
        target: "comp",
        targetHandle: "in:sidechain:key",
      },
    });
    // On the body, its audio input comes before its key.
    expect(dropOnNode(loose, fromB, "comp", null)).toEqual({
      connect: {
        source: "src-b",
        sourceHandle: AUDIO_OUT_HANDLE,
        target: "comp",
        targetHandle: AUDIO_IN_HANDLE,
      },
    });
  });

  test("a second station dropped on a Merge input connects", () => {
    const mix = createPaletteNode("merge", "mix", { x: 400, y: 0 });
    if (!mix) {
      throw new Error("Expected a Merge");
    }
    const merged = {
      ...patch,
      edges: [
        ...patch.edges.filter((edge) => edge.source !== "src-a"),
        { ...patch.edges[0], id: "a-mix", source: "src-a", target: "mix" },
        {
          ...patch.edges[0],
          id: "mix-out",
          source: "mix",
          target: SPEAKERS_NODE_ID,
        },
      ],
      nodes: [...patch.nodes, mix],
    } as typeof patch;

    expect(dropOnNode(merged, fromB, "mix", AUDIO_IN_HANDLE)).toEqual({
      connect: {
        source: "src-b",
        sourceHandle: AUDIO_OUT_HANDLE,
        target: "mix",
        targetHandle: AUDIO_IN_HANDLE,
      },
    });
  });
});

describe("dropOnNode: occupied inputs", () => {
  const comp = createPaletteNode("Compressor", "comp", { x: 400, y: 0 });
  if (!comp) {
    throw new Error("Expected a Compressor");
  }
  const fed = {
    ...patch,
    edges: [
      ...patch.edges,
      {
        ...patch.edges[0],
        id: "a-key",
        source: "src-a",
        target: "comp",
        targetHandle: "in:sidechain:key",
      },
    ],
    nodes: [...patch.nodes, comp],
  } as typeof patch;
  const fromB: PaletteFrom = {
    handle: AUDIO_OUT_HANDLE,
    node: "src-b",
    type: "source",
  };
  test("an occupied key sums another key cable", () => {
    expect(dropOnNode(fed, fromB, "comp", "in:sidechain:key")).toEqual({
      connect: {
        source: "src-b",
        sourceHandle: AUDIO_OUT_HANDLE,
        target: "comp",
        targetHandle: "in:sidechain:key",
      },
    });
  });

  test("an occupied audio input takes the cable beside the one it has", () => {
    const into = {
      ...fed,
      edges: [
        ...patch.edges,
        { ...patch.edges[0], id: "a-comp", source: "src-a", target: "comp" },
        { ...patch.edges[0], id: "comp-out", source: "comp" },
      ],
    };
    expect(dropOnNode(into, fromB, "comp", AUDIO_IN_HANDLE)).toEqual({
      connect: {
        source: "src-b",
        sourceHandle: AUDIO_OUT_HANDLE,
        target: "comp",
        targetHandle: AUDIO_IN_HANDLE,
      },
    });
  });

  test("a refusal for another reason offers nothing to replace", () => {
    expect(dropOnNode(fed, fromB, "src-a", null)).toEqual({
      refuse: "A Station makes its own sound and takes no audio in",
    });
  });
});

describe("connectPorts", () => {
  test("lists only the ports a new cable could reach", () => {
    const loose = {
      ...patch,
      edges: patch.edges.filter((edge) => edge.source !== "src-b"),
    };

    expect(connectPorts(loose, SPEAKERS_NODE_ID)).toEqual([
      {
        handle: AUDIO_IN_HANDLE,
        label: "Input",
        targets: [
          {
            connection: {
              source: "src-b",
              sourceHandle: AUDIO_OUT_HANDLE,
              target: SPEAKERS_NODE_ID,
              targetHandle: AUDIO_IN_HANDLE,
            },
            key: `src-b ${AUDIO_OUT_HANDLE}`,
            label: "Station b audio",
          },
        ],
      },
    ]);
    expect(connectPorts(patch, "src-a")).toEqual([]);
  });

  test("offers cabled Split ports and a spare beyond the old branch cap", () => {
    const split = createPaletteNode("AudioEffectComposite", "split", {
      x: 0,
      y: 0,
    });
    const merge = createPaletteNode("merge", "merge", { x: 0, y: 0 });
    if (!(split && merge)) {
      throw new Error("Expected Split and Merge nodes");
    }
    const graph = nodeGraphSchema.parse({
      ...patch,
      edges: [
        {
          id: "in",
          source: "src-a",
          sourceHandle: AUDIO_OUT_HANDLE,
          target: "split",
          targetHandle: AUDIO_IN_HANDLE,
        },
        ...[1, 12].map((index) => ({
          id: `b${index}`,
          source: "split",
          sourceHandle: `out:audio:branch-${index}`,
          target: "merge",
          targetHandle: AUDIO_IN_HANDLE,
        })),
        {
          id: "out",
          source: "merge",
          sourceHandle: AUDIO_OUT_HANDLE,
          target: SPEAKERS_NODE_ID,
          targetHandle: AUDIO_IN_HANDLE,
        },
      ],
      nodes: [...patch.nodes, split, merge],
    });
    expect(validate(graph)).toEqual([]);
    const outputs = connectPorts(graph, "split")
      .map((port) => port.handle)
      .filter((handle) => handle.startsWith("out:"));
    expect(outputs).toEqual([
      "out:audio:branch-1",
      "out:audio:branch-2",
      "out:audio:branch-12",
    ]);
    expect(
      connectableHandles(graph, {
        handle: AUDIO_IN_HANDLE,
        node: "merge",
        type: "target",
      }).get(portKey("split", "out:audio:branch-2"))
    ).toMatchObject({ ok: true });
    expect(
      rewireTargets(graph, "b1", "source").find(
        (target) => target.key === "split out:audio:branch-2"
      )
    ).toMatchObject({ label: "Split branch 2", reason: null });
  });

  test("wide Splits keep their own spare ports across Connect queries", () => {
    const sources = buildNodeGraphFromTemplate("start-from-multiple", {
      saved: [radio("a"), radio("b")],
    });
    const branches = Array.from({ length: 24 }, (_, index) => index + 1);
    const routes = ["a", "b"].map((id, index) => ({
      edges: [
        {
          id: `in-${id}`,
          source: `src-${id}`,
          sourceHandle: AUDIO_OUT_HANDLE,
          target: `split-${id}`,
          targetHandle: AUDIO_IN_HANDLE,
        },
        ...branches
          .filter((branch) => branch !== index + 2)
          .map((branch) => ({
            id: `${id}-${branch}`,
            source: `split-${id}`,
            sourceHandle: `out:audio:branch-${branch}`,
            target: `merge-${id}`,
            targetHandle: AUDIO_IN_HANDLE,
          })),
        {
          id: `out-${id}`,
          source: `merge-${id}`,
          sourceHandle: AUDIO_OUT_HANDLE,
          target: SPEAKERS_NODE_ID,
          targetHandle: AUDIO_IN_HANDLE,
        },
      ],
      nodes: [
        createPaletteNode("AudioEffectComposite", `split-${id}`, {
          x: 0,
          y: 0,
        }),
        createPaletteNode("merge", `merge-${id}`, { x: 0, y: 0 }),
      ],
    }));
    const graph = nodeGraphSchema.parse({
      ...sources,
      edges: routes.flatMap((route) => route.edges),
      nodes: [...sources.nodes, ...routes.flatMap((route) => route.nodes)],
    });
    expect(validate(graph)).toEqual([]);

    for (const [index, id] of ["a", "b"].entries()) {
      const input = connectPorts(graph, `merge-${id}`).find(
        (port) => port.handle === AUDIO_IN_HANDLE
      );
      expect(
        input?.targets
          .filter((target) => target.connection.source === `split-${id}`)
          .map((target) => target.key)
      ).toEqual([`split-${id} out:audio:branch-${index + 2}`]);
      expect(
        connectPorts(graph, `split-${id}`)
          .map((port) => port.handle)
          .filter((handle) => handle.startsWith("out:"))
      ).toEqual(branches.map((branch) => `out:audio:branch-${branch}`));
    }

    const changed = {
      ...graph,
      edges: graph.edges.filter((edge) => edge.id !== "a-1"),
    };
    expect(
      connectPorts(changed, "split-a")
        .map((port) => port.handle)
        .filter((handle) => handle.startsWith("out:"))
    ).toEqual(
      branches
        .filter((branch) => branch !== 2)
        .map((branch) => `out:audio:branch-${branch}`)
    );
  });

  test("offers only the bands a Band Split has", () => {
    const bands = createPaletteNode("FrequencySplit", "bands", { x: 0, y: 0 });
    if (!bands) {
      throw new Error("Expected a Band Split");
    }

    expect(
      connectPorts({ ...patch, nodes: [...patch.nodes, bands] }, "bands")
        .map((port) => port.handle)
        .filter((handle) => handle.startsWith("out:"))
    ).toEqual(["out:audio:band-1", "out:audio:band-2", "out:audio:band-3"]);
  });
});

describe("resetEffect", () => {
  test("a Split resets to the branch names it was created with", () => {
    const effect = createNodeEffectConfig("AudioEffectComposite", "split");
    const reset = resetEffect({ ...effect, chains: [], enabled: true });

    expect(reset.enabled).toBe(true);
    expect(
      isEffectContainer(reset) ? reset.chains.map((chain) => chain.name) : null
    ).toEqual(["Branch 1", "Branch 2"]);
  });

  test("a Band Split keeps its band count and resets its crossovers", () => {
    const three = createPaletteNode("FrequencySplit", "bands", { x: 0, y: 0 });
    if (three?.type !== "FrequencySplit") {
      throw new Error("Expected a Band Split");
    }
    const { effect } = three.data;
    if (effect.type !== "FrequencySplit") {
      throw new Error("Expected a Band Split effect");
    }
    const reset = resetEffect({
      ...effect,
      crossoverFrequencies: [400, 4000],
      enabled: false,
    });

    expect(reset).toEqual({ ...effect, enabled: false });
  });
});

describe("rewireTargets", () => {
  // KEXP → Compressor (keyed by Radio 4) → Speakers, Radio 4 → Speakers.
  const duck = buildNodeGraphFromTemplate("duck", {
    saved: [
      radio("kexp", { name: "KEXP", order: 0 }),
      radio("r4", { name: "BBC Radio 4", order: 1 }),
    ],
  });
  const reasons = (graph: typeof duck, edgeId: string) =>
    Object.fromEntries(
      rewireTargets(graph, edgeId, "target").map((entry) => [
        entry.key,
        entry.reason,
      ])
    );

  test("an audio cable's destination can move onto a free key input", () => {
    const unkeyed = {
      ...duck,
      edges: duck.edges.filter((edge) => edge.id !== "src-r4->duck"),
    };
    expect(reasons(unkeyed, "src-r4->speakers")).toMatchObject({
      "duck in:sidechain:key": null,
    });
  });

  test("a key cable's destination can move back onto a normal input", () => {
    const unrouted = {
      ...duck,
      edges: duck.edges.filter((edge) => edge.id !== "src-r4->speakers"),
    };
    expect(reasons(unrouted, "src-r4->duck")).toMatchObject({
      [`${SPEAKERS_NODE_ID} ${AUDIO_IN_HANDLE}`]: null,
    });
  });
});

describe("cable surgery entries", () => {
  const fxEntry = (type: "Compressor" | "filter" | "Delay") =>
    ({
      id: type,
      kind: "node",
      name: type,
      section: "fx",
      type,
    }) satisfies PaletteNodeEntry;

  test("I on a cable offers only what goes into it, then inserts it", () => {
    const entries = paletteEntries(patch, { into: "src-a->speakers" });
    const sections = new Set(entries.map((entry) => entry.section));

    expect([...sections]).toEqual(["fx", "routing"]);
    const ids = entries.map((entry) => entry.id);
    expect(ids).toContain("filter");
    // A Merge passes one cable through; a Split's one branch closes at
    // the output.
    expect(ids).toContain("merge");
    expect(ids).toContain("AudioEffectComposite");

    const { graph, nodeId } = addPaletteNode(patch, fxEntry("Delay"), {
      into: "src-a->speakers",
      position: { x: 5, y: 5 },
    });
    expect(nodeId).toStartWith("Delay-");
    expect(graph.edges.map((edge) => `${edge.source}->${edge.target}`)).toEqual(
      [`src-a->${nodeId}`, `${nodeId}->speakers`, "src-b->speakers"]
    );
    expect(validate(graph)).toEqual([]);
  });

  test("a cable after an FX offers a Filter, as its own module", () => {
    const { graph: withComp, nodeId } = addPaletteNode(
      patch,
      fxEntry("Compressor"),
      {
        into: "src-a->speakers",
      }
    );

    const ids = paletteEntries(withComp, { into: `${nodeId}->speakers` }).map(
      (entry) => entry.id
    );

    expect(ids).toContain("Delay");
    expect(ids).toContain("filter");
  });

  test("Swap effect… lists every other plain effect, no splits", () => {
    const { graph: withComp, nodeId } = addPaletteNode(
      patch,
      fxEntry("Compressor")
    );

    const entries = paletteEntries(withComp, { swap: nodeId ?? "" });
    const ids = entries.map((entry) => entry.id);

    expect(entries.every((entry) => entry.section === "fx")).toBe(true);
    expect(ids).toContain("Delay");
    expect(ids).not.toContain("Compressor");
    expect(ids).not.toContain("AudioEffectComposite");
    expect(ids).not.toContain("filter");
    expect(ids).not.toContain("Werkstatt");
    expect(paletteEntries(withComp, { swap: "src-a" })).toEqual([]);
  });
});

test("station search filters do not add duplicate station shortcuts to the palette", () => {
  const entries = paletteEntries(patch, {
    radios: [
      radio("saved-one"),
      radio("saved-two"),
      radio("saved-one"),
      radio("hidden", { enabled: false }),
    ],
  });
  expect(
    entries
      .filter((entry) => entry.id.startsWith("station:"))
      .map((entry) => entry.id)
      .toSorted()
  ).toEqual(["station:saved-one", "station:saved-two"]);
  expect(
    entries
      .filter((entry) => entry.id.startsWith("platform:"))
      .map((entry) => entry.id)
      .toSorted()
  ).toEqual([
    "platform:bandcamp",
    "platform:mixcloud",
    "platform:radio-shows",
    "platform:soundcloud",
    "platform:youtube",
  ]);
});

test("insertion probes on a 40-node patch compile the unchanged baseline once", async () => {
  const compiler = await import("./compile");
  const graph = nodeGraphSchema.parse({
    ...buildNodeGraphFromTemplate("starter"),
    nodes: [
      ...buildNodeGraphFromTemplate("starter").nodes,
      ...Array.from({ length: 38 }, (_, index) => ({
        data: {},
        id: `loose-${index}`,
        position: { x: 0, y: index * 100 },
        type: "macro",
      })),
    ],
  });
  const compile = spyOn(compiler, "compile");
  try {
    const entries = paletteEntries(graph, { into: graph.edges[0].id });
    expect(
      entries.some((entry) => entry.kind === "node" && entry.type === "gain")
    ).toBe(true);
    // No per-type compilation of the original patch plus an isolated probe.
    expect(
      compile.mock.calls.filter(
        ([candidate]) => candidate.edges.length === graph.edges.length
      )
    ).toHaveLength(1);
    expect(compile.mock.calls[0][0]).toBe(graph);
    expect(compile.mock.calls.length).toBeLessThan(40);
  } finally {
    compile.mockRestore();
  }
});
