import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  spyOn,
  test,
} from "bun:test";

import { AudioPlaybackError } from "@avoid.quest/media";
import { current } from "@avoid.quest/media/queue";
import { Store } from "@tanstack/react-store";
import { Effect } from "effect";
import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import type { EffectConfig } from "@/lib/audio/effects/types";
import { writeLegacyRecord } from "@/lib/collections/migrations/legacy-records";
import {
  getPlaybackChannel,
  getPlaybackSession,
  playbackSessionsCollection,
  stopLegacyMultipleListeners,
} from "@/lib/collections/playback-sessions";
import { settingsCollection } from "@/lib/collections/settings";
import type { NodeBypasses, NodeSinkStatuses } from "@/lib/node-engine/engine";
import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";
import * as graphCompiler from "@/lib/node-graph/compile";
import { compile } from "@/lib/node-graph/compile";
import {
  moveNodes,
  setSourceStrip,
  setViewport,
} from "@/lib/node-graph/graph-edits";
import {
  commitNodeGraph,
  createNodeStore,
  undoNodeGraph,
} from "@/lib/node-graph/node-store";
import type { NodeStore } from "@/lib/node-graph/node-store";
import { NODE_GRAPH_VERSION, nodeGraphSchema } from "@/lib/node-graph/schema";
import type { NodeGraph, NodeGraphInput } from "@/lib/node-graph/schema";
import { deriveNodeChannels } from "@/lib/node-graph/session-channels";
import { buildNodeSessionFromGraph } from "@/lib/node-graph/template-sessions";
import { buildNodeGraphFromTemplate } from "@/lib/node-graph/templates";
import {
  resetAllPlaybackRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";

import { createNodePlayback } from "./node-playback";
import type { NodePlayback } from "./node-playback";
import { modes } from "./player/current";
import { CHROME, openFake, pretendBrowser } from "./player/fake-player";
import { createNodeEngineOn } from "./player/node-engine";

type NodeInput = NodeGraphInput["nodes"][number];

function radio(id: string): Radio {
  return {
    id,
    name: `Station ${id}`,
    streamUrl: `https://radio.example/${id}.mp3`,
  };
}

function station(
  id: string,
  data: { volume?: number; muted?: boolean; radio?: Radio | null } = {}
): NodeInput {
  return {
    data: { radio: radio(id), ...data },
    id,
    position: { x: 0, y: 0 },
    type: "station",
  };
}

const speakers: NodeInput = {
  data: { muted: false },
  id: "speakers",
  position: { x: 480, y: 0 },
  type: "speakers",
};

function reverb(id: string, overrides: Partial<EffectConfig> = {}): NodeInput {
  return {
    data: {
      effect: {
        ...createNodeEffectConfig("Reverb", id),
        enabled: true,
        ...overrides,
      },
    },
    id,
    position: { x: 240, y: 0 },
    type: "Reverb",
  } as NodeInput;
}

function cable(source: string, target: string) {
  return {
    id: `${source}->${target}`,
    source,
    sourceHandle: "out:audio:main",
    target,
    targetHandle: "in:audio:main",
  };
}

/** Each station wired straight to Speakers. */
function patch(stations: NodeInput[]): NodeGraph {
  return nodeGraphSchema.parse({
    edges: stations.map((node) => cable(node.id, "speakers")),
    nodes: [...stations, speakers],
    version: 3,
  });
}

function channelOf(nodeId: string): string {
  return `n:${nodeId}`;
}

async function resetCollections(): Promise<void> {
  await Promise.all([
    playbackSessionsCollection.stateWhenReady(),
    settingsCollection.stateWhenReady(),
  ]);
  for (const sessionId of Array.from(playbackSessionsCollection.state.keys())) {
    playbackSessionsCollection.delete(sessionId);
  }
  for (const settingsId of Array.from(settingsCollection.state.keys())) {
    settingsCollection.delete(settingsId);
  }
}

function insertSettings(): void {
  settingsCollection.insert({
    audio: {
      cueOutputId: null,
      delay: { cueDelayMs: 0, mainDelayMs: 0 },
      mainOutputId: "default",
    },
    id: "app-settings",
    player: { mode: "node", restoreStateOnLoad: true },
  });
}

function insertNodeSession(
  graph: NodeGraph = patch([]),
  masterVolume = 0.8
): void {
  playbackSessionsCollection.insert({
    activeChannelId: null,
    channels: [],
    crossfadePosition: 0.5,
    graph,
    headphoneVolume: 1,
    id: "node",
    masterVolume,
  });
}

/** A patch from its nodes and `source>target` cables. */
function wired(nodes: NodeInput[], cables: string[]): NodeGraph {
  return nodeGraphSchema.parse({
    edges: cables.map((pair) => {
      const [source = "", target = ""] = pair.split(">");
      return cable(source, target);
    }),
    nodes,
    version: 3,
  });
}

function mic(id: string, data: Record<string, unknown> = {}): NodeInput {
  return {
    data: {
      channelSelection: { left: 0, right: 1 },
      deviceId: "usb-mic",
      deviceLabel: "Desk mic",
      ...data,
    },
    id,
    position: { x: 0, y: 200 },
    type: "deviceIn",
  } as NodeInput;
}

function youtubeTrack(id: string): Radio {
  return {
    id,
    name: `Video ${id}`,
    platformMetadata: {
      itemType: "video",
      platform: "youtube",
      url: `https://www.youtube.com/watch?v=${id}`,
      videoId: id,
    },
    streamUrl: `https://media.example/${id}.m4a`,
  };
}

function trackNode(
  id: string,
  radioOf: Radio | null = youtubeTrack(id),
  type: "platform" | "file" = "platform"
): NodeInput {
  return {
    data: { radio: radioOf },
    id,
    position: { x: 0, y: 0 },
    type,
  } as NodeInput;
}

/** Node on the player, as far as the patch goes: the test says what sounds. */
function createHarness() {
  const fake = openFake();
  const store = createNodeStore();
  const otherTabListeners = new Set<() => void>();
  modes.player = fake.player;
  modes.createNodeEngine = createNodeEngineOn(fake.open, {
    follow: () => () => undefined,
    of: () => undefined,
  });
  const playback = createNodePlayback({
    bypasses: new Store<NodeBypasses>({}),
    otherTabWrites: (listener) => {
      otherTabListeners.add(listener);
      return () => otherTabListeners.delete(listener);
    },
    sinkStatuses: new Store<NodeSinkStatuses>({}),
    store,
  });
  harnessPlaybacks.add(playback);
  return {
    ...fake,
    /** What a source is to play. */
    given: (nodeId: string) => {
      const { queue } = fake.player.mix.channels[channelOf(nodeId)] ?? {};
      return queue && current(queue)?.radio;
    },
    otherTabListeners,
    playback,
    store,
  };
}
type Harness = ReturnType<typeof createHarness>;
const harnessPlaybacks = new Set<NodePlayback>();

/**
 * Stores `graph`, with its channels, as another tab's write reaches this
 * one: the collection syncs the stored JSON, then the tab hears of it.
 * `beforeTakenIn` runs once the tab heard, before it takes the patch in.
 * Returns the stored session as the other tab wrote it.
 */
async function writeFromOtherTab(
  harness: Harness,
  graph: NodeGraph,
  beforeTakenIn?: () => void
): Promise<ReturnType<typeof getPlaybackSession>> {
  const session = getPlaybackSession("node");
  if (!session) {
    throw new Error("No node session");
  }
  await writeLegacyRecord(
    playbackSessionsCollection,
    JSON.parse(
      JSON.stringify({
        ...session,
        channels: deriveNodeChannels(compile(graph), session.channels),
        graph,
      })
    )
  );
  await jest.advanceTimersByTimeAsync(0);
  const written = getPlaybackSession("node");
  for (const listener of harness.otherTabListeners) {
    listener();
  }
  beforeTakenIn?.();
  await jest.advanceTimersByTimeAsync(0);
  await harness.playback.whenSettled();
  return written;
}

/** Commits an edit and waits for its ops, fades included. */
async function commit(
  { playback, store }: Harness,
  update: (graph: NodeGraph) => NodeGraph,
  history?: Parameters<typeof commitNodeGraph>[2]
): Promise<void> {
  commitNodeGraph(update, store, history);
  await playback.whenSettled();
}

function withStation(
  nodeId: string,
  data: { volume?: number; muted?: boolean; radio?: Radio | null }
) {
  return (graph: NodeGraph): NodeGraph => ({
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.id === nodeId && node.type === "station"
        ? { ...node, data: { ...node.data, ...data } }
        : node
    ),
  });
}

function stationData(store: NodeStore, nodeId: string) {
  const node = store.state.graph?.nodes.find((entry) => entry.id === nodeId);
  return node?.type === "station" ? node.data : undefined;
}

const dataOf = ({ store }: Harness, nodeId: string) =>
  store.state.graph?.nodes.find(({ id }) => id === nodeId)?.data;

let leaveBrowser = (): void => undefined;
beforeEach(async () => {
  leaveBrowser = pretendBrowser(CHROME);
  await resetCollections();
  resetAllPlaybackRuntime();
  insertSettings();
  jest.useFakeTimers();
});

afterEach(async () => {
  for (const playback of harnessPlaybacks) {
    // A patch left on would hear the next test's.
    await playback.deactivate();
  }
  harnessPlaybacks.clear();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  modes.player = undefined;
  modes.createNodeEngine = undefined;
  leaveBrowser();
  stopLegacyMultipleListeners();
  await resetCollections();
  resetAllPlaybackRuntime();
});

/** The version of a patch from a later release. */
const NEWER = NODE_GRAPH_VERSION + 1;

describe("Node Playback", () => {
  test("opens a patch with nothing playing, and caches its channels", async () => {
    insertNodeSession(
      patch([station("a"), station("b", { muted: true, volume: 0.35 })]),
      0.23
    );
    const harness = createHarness();
    await harness.playback.activate();
    expect(harness.played).not.toHaveBeenCalled();
    expect(harness.given("a")?.id).toBe("a");
    expect(getPlaybackSession("node")?.channels).toMatchObject([
      { id: channelOf("a"), muted: false, role: "node" },
      { id: channelOf("b"), muted: true, volume: 0.35 },
    ]);
    expect(getPlaybackSession("node")?.masterVolume).toBe(0.23);
  });

  test("keeps the patch, paused, for who doesn't want the last state back", async () => {
    const graph = patch([station("authored", { volume: 0.42 })]);
    insertNodeSession(graph, 0.23);
    settingsCollection.update("app-settings", (draft) => {
      draft.player.restoreStateOnLoad = false;
    });
    const harness = createHarness();
    await harness.playback.activate();
    expect(harness.store.state.graph).toEqual(graph);
    expect(harness.played).not.toHaveBeenCalled();
    expect(getPlaybackSession("node")?.masterVolume).toBe(0.23);
  });

  test("a node session without a graph loads the Starter patch", async () => {
    playbackSessionsCollection.insert({
      activeChannelId: null,
      channels: [],
      crossfadePosition: 0.5,
      headphoneVolume: 1,
      id: "node",
      masterVolume: 0.8,
    });
    const harness = createHarness();
    await harness.playback.activate();
    expect(harness.store.state.graph).toEqual(
      buildNodeGraphFromTemplate("starter")
    );
  });

  test("a future patch cannot compile, edit, or play its cached channels", async () => {
    const session = buildNodeSessionFromGraph(patch([station("a")]));
    const graph = { ...session.graph, futureField: "keep me", version: NEWER };
    await writeLegacyRecord(playbackSessionsCollection, { ...session, graph });
    await jest.advanceTimersByTimeAsync(0);
    const harness = createHarness();
    const { playback, store } = harness;
    await playback.activate();
    expect(store.state.graph).toBeNull();
    expect(store.state.readOnlyVersion).toBe(NEWER);
    expect(
      commitNodeGraph(
        (now) => ({ ...now, viewport: { ...now.viewport, x: 123 } }),
        store,
        "snapshot"
      )
    ).toBe(false);
    await playback.playAll();
    await playback.setPlaying("a", true);
    playback.setVolume("a", 0.3);
    playback.setMasterVolume(0.4);
    playback.toggleMasterMute();
    playback.flush();
    await playback.whenSettled();
    expect(harness.played).not.toHaveBeenCalled();
    expect(JSON.stringify(getPlaybackSession("node")?.graph)).toBe(
      JSON.stringify(graph)
    );
    expect(getPlaybackSession("node")?.masterVolume).toBe(session.masterVolume);
  });

  test("commits in one tick apply as one batch", async () => {
    insertNodeSession(patch([station("a")]));
    const harness = createHarness();
    await harness.playback.activate();
    const compiled = spyOn(graphCompiler, "compile");
    try {
      commitNodeGraph(withStation("a", { volume: 0.5 }), harness.store);
      commitNodeGraph(withStation("a", { volume: 0.6 }), harness.store);
      await harness.playback.whenSettled();
      expect(compiled).toHaveBeenCalledTimes(1);
    } finally {
      compiled.mockRestore();
    }
    expect(harness.player.mix.channels[channelOf("a")]?.volume).toBe(0.6);
  });

  test("flush applies a pending commit, so a start right after it plays in the same task", async () => {
    insertNodeSession(patch([station("a")]));
    const harness = createHarness();
    await harness.playback.activate();
    commitNodeGraph(() => patch([station("a"), station("b")]), harness.store);
    harness.playback.flush();
    const started = harness.playback.setPlaying("b", true);
    // No await yet: the play call ran inside the caller's gesture.
    expect(harness.played).toHaveBeenCalledWith(channelOf("b"));
    await started;
  });

  test("ignores store commits once deactivated", async () => {
    insertNodeSession(patch([station("a")]));
    const harness = createHarness();
    await harness.playback.activate();
    await harness.playback.deactivate();
    await commit(harness, () => patch([station("a"), station("b")]));
    expect(harness.given("b")).toBeUndefined();
    expect(getPlaybackSession("node")?.channels.map(({ id }) => id)).toEqual([
      channelOf("a"),
    ]);
  });

  test("a source that was taken out while it played comes back paused", async () => {
    insertNodeSession(patch([station("a"), station("b")]));
    const harness = createHarness();
    await harness.playback.activate();
    await harness.playback.setPlaying("a", true);
    harness.say(channelOf("a"), { status: "playing" });
    await commit(harness, () => patch([station("b")]));
    await commit(harness, () => patch([station("a"), station("b")]));
    expect(harness.played).toHaveBeenCalledTimes(1);
  });

  test("nine nested Splits persist with an issue instead of throwing in storePatch", async () => {
    insertNodeSession(patch([station("a")]));
    const harness = createHarness();
    await harness.playback.activate();
    const nodes: NodeInput[] = [station("a"), speakers];
    const edges = [cable("a", "split1"), cable("merge1", "speakers")];
    for (let level = 1; level <= 9; level += 1) {
      const id = `split${level}`;
      const meeting = `merge${level}`;
      nodes.push(
        {
          data: { effect: createNodeEffectConfig("AudioEffectComposite", id) },
          id,
          position: { x: 0, y: 0 },
          type: "AudioEffectComposite",
        },
        { data: {}, id: meeting, position: { x: 0, y: 0 }, type: "merge" }
      );
      edges.push(
        { ...cable(id, meeting), sourceHandle: "out:audio:branch-2" },
        {
          ...cable(id, level === 9 ? "verb" : `split${level + 1}`),
          sourceHandle: "out:audio:branch-1",
        },
        level === 9
          ? cable("verb", meeting)
          : cable(`merge${level + 1}`, meeting)
      );
    }
    nodes.push(reverb("verb"));
    const graph = nodeGraphSchema.parse({ edges, nodes, version: 3 });
    expect(() =>
      commitNodeGraph(() => graph, harness.store, "snapshot")
    ).not.toThrow();
    await harness.playback.whenSettled();
    expect(() => harness.playback.flush()).not.toThrow();
    expect(getPlaybackSession("node")?.graph).toEqual(graph);
    expect(compile(graph).issues).toEqual([
      {
        code: "split-depth",
        id: "split9",
        message: "Effects nest at most 8 deep so the patch can be saved",
        target: "node",
      },
    ]);
    expect(getPlaybackChannel("node", channelOf("a"))?.effects).toEqual([]);
    await harness.playback.deactivate();
  });

  test("keeps a commit queued in the same tick as deactivation", async () => {
    insertNodeSession(patch([station("a")]));
    const harness = createHarness();
    await harness.playback.activate();

    commitNodeGraph(() => patch([station("a"), station("b")]), harness.store);
    await harness.playback.deactivate();

    expect(
      getPlaybackSession("node")?.graph?.nodes.map((node) => node.id)
    ).toEqual(["a", "b", "speakers"]);
    expect(
      getPlaybackSession("node")?.channels.map((channel) => channel.id)
    ).toEqual([channelOf("a"), channelOf("b")]);
  });
});

describe("Node Playback volume and mute", () => {
  test("raising a Station volume clears its mute", async () => {
    insertNodeSession(patch([station("a", { muted: true, volume: 0.35 })]));
    const harness = createHarness();
    await harness.playback.activate();
    harness.playback.setVolume("a", 0.7);
    await harness.playback.whenSettled();
    const now = { muted: false, volume: 0.7 };
    expect(getPlaybackChannel("node", channelOf("a"))).toMatchObject(now);
    expect(harness.player.mix.channels[channelOf("a")]).toMatchObject(now);
  });

  test("a volume change on a muted Station leaves it muted", async () => {
    insertNodeSession(patch([station("a", { muted: true, volume: 0.35 })]));
    const harness = createHarness();
    await harness.playback.activate();
    harness.playback.setVolume("a", 0);
    await harness.playback.whenSettled();
    expect(getPlaybackChannel("node", channelOf("a"))).toMatchObject({
      muted: true,
      volume: 0,
    });
  });

  test("a master volume that something else saved is heard once Node is told", async () => {
    insertNodeSession(patch([station("a")]), 0.8);
    const harness = createHarness();
    await harness.playback.activate();
    const main = () => harness.player.mix.outputs?.main?.volume;
    expect(main()).toBe(0.8);
    playbackSessionsCollection.update("node", (draft) => {
      draft.masterVolume = 0.3;
    });
    harness.playback.masterVolumeChanged();
    expect(main()).toBe(0.3);
  });

  test("preserves Station and master volume across mute toggles", async () => {
    insertNodeSession(patch([station("a", { volume: 0.35 })]));
    const harness = createHarness();
    await harness.playback.activate();

    harness.playback.toggleMute("a");
    await harness.playback.whenSettled();
    expect(getPlaybackChannel("node", channelOf("a"))).toMatchObject({
      muted: true,
      volume: 0.35,
    });
    expect(stationData(harness.store, "a")).toMatchObject({
      muted: true,
      volume: 0.35,
    });
    harness.playback.toggleMute("a");
    await harness.playback.whenSettled();
    expect(getPlaybackChannel("node", channelOf("a"))).toMatchObject({
      muted: false,
      volume: 0.35,
    });

    harness.playback.toggleMasterMute();
    expect(getPlaybackSession("node")?.masterVolume).toBe(0);
    harness.playback.toggleMasterMute();
    expect(getPlaybackSession("node")?.masterVolume).toBe(0.8);
  });

  test("unmuting a zero volume restores the latest volume a commit set", async () => {
    insertNodeSession(patch([station("a", { volume: 0.35 })]));
    const harness = createHarness();
    await harness.playback.activate();

    await commit(harness, withStation("a", { volume: 0.7 }));
    harness.playback.setVolume("a", 0);
    await harness.playback.whenSettled();
    harness.playback.toggleMute("a");
    await harness.playback.whenSettled();

    expect(stationData(harness.store, "a")?.volume).toBe(0.7);
  });

  test("restores a positive Station volume when persisted state starts at zero", async () => {
    insertNodeSession(patch([station("a", { volume: 0 })]));
    const harness = createHarness();
    await harness.playback.activate();

    harness.playback.toggleMute("a");
    await harness.playback.whenSettled();

    expect(getPlaybackChannel("node", channelOf("a"))?.volume).toBe(1);
  });

  test("unmuting a persisted muted zero-volume Station restores volume", async () => {
    insertNodeSession(patch([station("a", { muted: true, volume: 0 })]));
    const harness = createHarness();
    await harness.playback.activate();

    harness.playback.toggleMute("a");
    await harness.playback.whenSettled();

    expect(getPlaybackChannel("node", channelOf("a"))).toMatchObject({
      muted: false,
      volume: 1,
    });
  });

  test("restores a positive master volume when persisted state starts muted", async () => {
    insertNodeSession(patch([]), 0);
    const harness = createHarness();

    await harness.playback.activate();
    harness.playback.toggleMasterMute();

    expect(getPlaybackSession("node")?.masterVolume).toBe(1);
  });
});

describe("Node Playback across tabs", () => {
  const micInput = (monitor: boolean): NodeInput =>
    ({
      data: {
        channelSelection: { left: 0, right: 1 },
        deviceId: "usb-mic",
        deviceLabel: "Desk mic",
        strip: { monitor },
      },
      id: "mic",
      position: { x: 0, y: 200 },
      type: "deviceIn",
    }) as NodeInput;

  test("takes in another tab's newer patch as no undo step, without writing it back", async () => {
    insertNodeSession(patch([station("a")]));
    const harness = createHarness();
    await harness.playback.activate();
    commitNodeGraph(
      withStation("a", { volume: 0.5 }),
      harness.store,
      "snapshot"
    );
    await harness.playback.whenSettled();
    expect(harness.store.state.history.past).toHaveLength(1);
    const written = await writeFromOtherTab(
      harness,
      patch([station("a", { volume: 0.3 }), station("b")])
    );
    expect(getPlaybackSession("node")).toBe(written);
    expect(stationData(harness.store, "a")?.volume).toBe(0.3);
    expect(harness.given("b")?.id).toBe("b");
    // Undo can't bring back the patch the other tab replaced.
    expect(harness.store.state.history.past).toEqual([]);
    expect(undoNodeGraph(harness.store)).toBe(false);
  });

  test("settles a patch whose FX moved to openDAW, stored or from another tab", async () => {
    const page = globalThis as { crossOriginIsolated?: boolean };
    const { AudioWorkletNode } = globalThis;
    page.crossOriginIsolated = true;
    Object.assign(globalThis, { AudioWorkletNode: class {} });
    const moved = (volume: number) =>
      nodeGraphSchema.parse({
        edges: [
          cable("a", "verb"),
          cable("a", "speakers"),
          cable("verb", "speakers"),
        ],
        moved: ["verb"],
        nodes: [station("a", { volume }), reverb("verb"), speakers],
        version: 3,
      });
    const gains = (graph?: NodeGraph | null) =>
      graph?.edges.map(({ gain }) => gain);
    const down = expect.closeTo(Math.SQRT1_2, 10);
    try {
      insertNodeSession(moved(0.5));
      const harness = createHarness();
      await harness.playback.activate();
      expect(gains(harness.store.state.graph)).toEqual([down, down, 1]);
      expect(gains(getPlaybackSession("node")?.graph)).toEqual([down, down, 1]);

      await writeFromOtherTab(harness, moved(0.3));
      expect(stationData(harness.store, "a")?.volume).toBe(0.3);
      expect(gains(harness.store.state.graph)).toEqual([down, down, 1]);
    } finally {
      delete page.crossOriginIsolated;
      Object.assign(globalThis, { AudioWorkletNode });
    }
  });

  test("this tab's next edit builds on the other tab's patch", async () => {
    insertNodeSession(patch([station("a")]));
    const harness = createHarness();
    await harness.playback.activate();
    await writeFromOtherTab(harness, patch([station("a"), station("b")]));

    await commit(harness, withStation("a", { volume: 0.2 }));

    const stored = getPlaybackSession("node")?.graph;
    expect(stored?.nodes.map((node) => node.id).toSorted()).toEqual([
      "a",
      "b",
      "speakers",
    ]);
    expect(stored?.nodes.find((node) => node.id === "a")?.data).toMatchObject({
      volume: 0.2,
    });
  });

  test("an unchanged patch, or another tab's Monitor, leaves this tab's editor as it is", async () => {
    const own = patch([station("a"), micInput(false)]);
    insertNodeSession(own);
    const harness = createHarness();
    await harness.playback.activate();
    commitNodeGraph(
      withStation("a", { volume: 0.4 }),
      harness.store,
      "snapshot"
    );
    await harness.playback.whenSettled();
    const { graph, history } = harness.store.state;
    if (!graph) {
      throw new Error("No graph");
    }

    await writeFromOtherTab(harness, graph);
    await writeFromOtherTab(harness, {
      ...graph,
      nodes: graph.nodes.map((node) =>
        node.type === "deviceIn"
          ? {
              ...node,
              data: {
                ...node.data,
                strip: { ...node.data.strip, monitor: true },
              },
            }
          : node
      ),
    });

    expect(harness.store.state.graph).toBe(graph);
    expect(harness.store.state.history).toBe(history);
  });

  test("keeps each tab's own Monitor when it takes in a patch", async () => {
    insertNodeSession(patch([station("a"), micInput(false)]));
    const harness = createHarness();
    await harness.playback.activate();
    commitNodeGraph(
      (graph) => setSourceStrip(graph, "mic", { monitor: true }),
      harness.store,
      "rebase"
    );
    await harness.playback.whenSettled();

    await writeFromOtherTab(
      harness,
      patch([station("a", { volume: 0.6 }), micInput(false)])
    );

    const own = dataOf(harness, "mic");
    expect(stationData(harness.store, "a")?.volume).toBe(0.6);
    expect(own).toMatchObject({ strip: { monitor: true } });
  });

  test("keeps an edit made while another tab's patch loads, and says so", async () => {
    const warning = spyOn(toast, "warning");
    insertNodeSession(patch([station("a")]));
    const harness = createHarness();
    await harness.playback.activate();

    await writeFromOtherTab(harness, patch([station("a"), station("b")]), () =>
      commitNodeGraph(withStation("a", { volume: 0.2 }), harness.store)
    );

    expect(stationData(harness.store, "b")).toBeUndefined();
    expect(
      getPlaybackSession("node")?.graph?.nodes.find((node) => node.id === "a")
        ?.data
    ).toMatchObject({ volume: 0.2 });
    expect(warning).toHaveBeenCalledTimes(1);
    warning.mockRestore();
  });

  test("stops hearing other tabs once Node stops", async () => {
    insertNodeSession(patch([station("a")]));
    const harness = createHarness();
    await harness.playback.activate();
    expect(harness.otherTabListeners.size).toBe(1);

    await harness.playback.deactivate();

    expect(harness.otherTabListeners.size).toBe(0);
  });
});

describe("a microphone in the patch", () => {
  const denied = () =>
    Effect.fail(
      new AudioPlaybackError({ code: "NotAllowedError", message: "denied" })
    );
  const openMic = async (monitor = false) => {
    insertNodeSession(
      wired(
        [mic("mic", { strip: { monitor } }), station("a"), speakers],
        ["mic>speakers", "a>speakers"]
      )
    );
    const harness = createHarness();
    await harness.playback.activate();
    const isLive = () => dataOf(harness, "mic");
    return { harness, isLive };
  };
  const strip = (monitor: boolean) => ({ strip: { monitor } });

  test("is off in a patch that was saved with it on, and Play all leaves it off", async () => {
    // It was live when the page went away.
    setPlaybackChannelRuntime(channelOf("mic"), () => ({ isPlaying: true }));
    const { harness, isLive } = await openMic(true);
    expect(isLive()).toMatchObject(strip(false));
    await harness.playback.playAll();
    expect(harness.played.mock.calls).toEqual([[channelOf("a")]]);
  });

  test("stays on once it goes live, and is off again when it can't", async () => {
    const { harness, isLive } = await openMic();
    harness.whenPlayed((id) => {
      harness.say(id, { status: "playing" });
      return Effect.void;
    });
    await harness.playback.setPlaying("mic", true);
    expect(isLive()).toMatchObject(strip(true));
    await harness.playback.setPlaying("mic", false);
    expect(isLive()).toMatchObject(strip(false));
    harness.whenPlayed((id) => {
      harness.say(id, { paused: true, status: "failed" });
      return denied();
    });
    const start = harness.playback.setPlaying("mic", true);
    expect(isLive()).toMatchObject(strip(true));
    await start;
    expect(isLive()).toMatchObject(strip(false));
    // No undo step ever turned it on or off.
    expect(harness.store.state.history.past).toEqual([]);
  });

  test("volume and mute work on an Audio input like on a Station", async () => {
    insertNodeSession(wired([mic("mic"), speakers], ["mic>speakers"]));
    const harness = createHarness();
    await harness.playback.activate();

    harness.playback.setVolume("mic", 0.4);
    harness.playback.toggleMute("mic");
    await harness.playback.whenSettled();

    const node = harness.store.state.graph?.nodes.find(
      (entry) => entry.id === "mic"
    );
    expect(node?.data).toMatchObject({ muted: true, volume: 0.4 });
    expect(getPlaybackChannel("node", channelOf("mic"))).toMatchObject({
      muted: true,
      volume: 0.4,
    });
  });
});

describe("a track in the patch", () => {
  test("seek, Set cue and Cue, which a station doesn't have", async () => {
    insertNodeSession(patch([trackNode("video"), station("a")]));
    const harness = createHarness();
    await harness.playback.activate();
    await harness.playback.setPlaying("video", true);
    harness.say(channelOf("video"), { duration: 180, status: "playing" });
    harness.playback.seek("video", 90);
    expect(harness.sought).toHaveBeenLastCalledWith(channelOf("video"), 90);
    // The fake player is at 12 s, always.
    harness.playback.setCue("video");
    await harness.playback.whenSettled();
    expect(dataOf(harness, "video")).toMatchObject({ strip: { cue: 12 } });
    harness.playback.jumpToCue("video");
    expect(harness.sought).toHaveBeenLastCalledWith(channelOf("video"), 12);
    harness.playback.seek("a", 5);
    harness.playback.setCue("a");
    harness.playback.jumpToCue("a");
    expect(harness.sought).toHaveBeenCalledTimes(2);
  });

  const albumOf = (songs: string): Radio => {
    const tracks = songs.split("").map((title) => ({
      streamUrl: `https://media.example/${title}.mp3`,
      title,
    }));
    return {
      ...radio("album"),
      platformMetadata: {
        currentTrackIndex: 0,
        displayName: "album",
        duration: 0,
        fileName: "album",
        fileSize: 0,
        isLocal: false,
        itemType: "playlist",
        mimeType: "audio/mpeg",
        platform: "static-audio",
        streamUrl: tracks[0]?.streamUrl ?? "",
        tracks,
        url: "",
      },
      streamUrl: tracks[0]?.streamUrl ?? "",
    };
  };
  const openAlbum = async (songs: string) => {
    insertNodeSession(patch([trackNode("album", albumOf(songs))]));
    const harness = createHarness();
    await harness.playback.activate();
    await harness.playback.setPlaying("album", true);
    const id = channelOf("album");
    harness.say(id, { status: "playing" });
    const song = () => harness.given("album")?.streamUrl.at(-5) ?? "";
    /** The player goes on by itself, and tells. */
    const next = async () => {
      harness.player.turn(`${id}:next`);
      harness.say(id, { status: "playing" });
      await harness.playback.whenSettled();
    };
    return { harness, next, song };
  };

  test.each(["ABAC", "AAB"])(
    "an album that repeats a song plays to its end: %s",
    async (songs) => {
      const { harness, next, song } = await openAlbum(songs);
      let heard = song();
      for (let at = 1; at < songs.length; at += 1) {
        await next();
        heard += song();
      }
      expect(heard).toBe(songs);
      // What is saved is where it is.
      expect(dataOf(harness, "album")).toMatchObject({
        radio: { platformMetadata: { currentTrackIndex: songs.length - 1 } },
      });
    }
  );

  test("a repeated song picked later in the list goes on from there", async () => {
    const { harness, next, song } = await openAlbum("ABAC");
    await harness.playback.playTrack("album", 2);
    await harness.playback.whenSettled();
    expect(song()).toBe("A");
    expect(harness.played).toHaveBeenCalledTimes(2);
    await next();
    expect(song()).toBe("C");
  });

  test("a track that is picked after its source went has no effect", async () => {
    const { harness } = await openAlbum("AB");
    await commit(harness, () => patch([]));
    const { graph } = harness.store.state;
    await harness.playback.playTrack("album", 1);
    expect(harness.store.state.graph).toBe(graph);
    expect(harness.played).toHaveBeenCalledTimes(1);
  });
});

test("moving nodes and the view is saved and undone without compiling the patch", async () => {
  insertNodeSession(patch([station("a")]));
  const harness = createHarness();
  await harness.playback.activate();
  const compiled = spyOn(graphCompiler, "compile");
  const changed = spyOn(harness.player, "change");
  try {
    const original = harness.store.state.graph;
    const to = (x: number) => (graph: NodeGraph) =>
      moveNodes(graph, new Map([["a", { x, y: 30 }]]));
    await commit(harness, to(20), "snapshot");
    await commit(
      harness,
      (graph) => setViewport(graph, { x: 100, y: 200, zoom: 0.75 }),
      "snapshot"
    );
    await commit(harness, to(21), "snapshot");
    // A key that is held down.
    await commit(harness, to(22), "amend");
    expect(getPlaybackSession("node")?.graph).toEqual(
      harness.store.state.graph ?? undefined
    );
    undoNodeGraph(harness.store);
    await harness.playback.whenSettled();
    const [node] = harness.store.state.graph?.nodes ?? [];
    expect(node?.position).toEqual({ x: 20, y: 30 });
    undoNodeGraph(harness.store);
    undoNodeGraph(harness.store);
    await harness.playback.whenSettled();
    expect(harness.store.state.graph).toBe(original);
    expect(compiled).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    await commit(harness, (graph) => setSourceStrip(graph, "a", { pan: 0.5 }));
    expect(compiled).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    compiled.mockRestore();
    changed.mockRestore();
  }
});
