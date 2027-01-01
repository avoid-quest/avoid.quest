/**
 * Node Playback
 *
 * Every graph commit in the node store is compiled, stored and applied to
 * the activation's engine (player/node-engine) as one batch in a
 * microtask; the saved session is never read for a lane.
 *
 * `session.channels` is written as the derived cache (`n:<nodeId>`, role
 * "node") in the same update as the graph, and master volume is the Speakers
 * gain.
 *
 * An Audio input's lane is a live capture. Restore never opens a mic: a
 * loaded patch has every Monitor off.
 *
 * Every tab writes its whole patch, so another tab's edit is taken in as
 * it arrives through storage, or this tab's next edit would write over it.
 * A changed patch loads like an activation's: no undo step, a fresh
 * history, each tab's own Monitors kept, and nothing written back. An edit
 * this tab writes while that patch loads wins instead, and a toast says the
 * other tab's change was replaced.
 */

import { captureError } from "@avoid.quest/error";
import { deepEquals } from "@tanstack/react-db";
import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import { createNodeSessionPersistence } from "@/lib/collections/node-session-persistence";
import {
  getNodeSessionReadOnlyVersion,
  getPlaybackSession,
  hydrateNodeGraphNamModels,
  playbackSessionsCollection,
  subscribeToOtherTabSessionWrites,
  takeOtherTabNodeGraph,
  updatePlaybackSession,
} from "@/lib/collections/playback-sessions";
import type { PlaybackSessionRecord } from "@/lib/collections/playback-sessions";
import { resolveDjPlatformStreamUrl } from "@/lib/dj-platform-stream-port";
import { laneChannelId } from "@/lib/node-graph/compile";
import type { EnginePlan } from "@/lib/node-graph/compile";
import { compiledPlan } from "@/lib/node-graph/compiled-plan";
import {
  setSourceRadio,
  setSourceStrip,
  withMonitorsOff,
} from "@/lib/node-graph/graph-edits";
import { createModulationRuntime } from "@/lib/node-graph/modulation-runtime";
import { modulationWorkletUrl } from "@/lib/node-graph/modulation-worklet-url";
import { openNodeGraph } from "@/lib/node-graph/moved-fx";
import {
  adoptNodeGraph,
  commitNodeGraph,
  loadNodeGraphMigration,
  nodeStore,
} from "@/lib/node-graph/node-store";
import type { NodeStore } from "@/lib/node-graph/node-store";
import { isRadioSourceNode } from "@/lib/node-graph/schema";
import type { GraphNode, NodeGraph } from "@/lib/node-graph/schema";
import { deriveNodeChannels } from "@/lib/node-graph/session-channels";
import { buildNodeGraphFromTemplate } from "@/lib/node-graph/templates";
import {
  getPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";

import { nodeBypasses, nodeSinkStatuses } from "./node-engine/engine.js";
import type { NodeEngine, NodeEngineOptions } from "./node-engine/engine.js";
import { capturePlaybackActionError } from "./playback-action-errors.js";
import { modes } from "./player/current";

export {
  type NodeBypassStore,
  type NodeBypasses,
  type NodeSinkStatuses,
  nodeBypasses,
  nodeSinkStatuses,
} from "./node-engine/engine.js";

export type NodePlayback = {
  activate: () => Promise<void>;
  deactivate: () => Promise<void>;
  /**
   * Applies a pending commit now instead of in its microtask, so a start
   * right after an edit (a Station added from search) stays synchronous up
   * to the play call, inside the user's gesture.
   */
  flush: () => void;
  pauseAll: () => void;
  /**
   * Plays every Station, Track and File; an Audio input goes live only
   * from its own Go live.
   */
  playAll: () => Promise<void>;
  retryOutputDevice: (nodeId: string) => void;
  setMasterVolume: (volume: number) => void;
  /** The session's master volume changed elsewhere, e.g. an import. */
  masterVolumeChanged: () => void;
  /** Starts or stops a source's lane: a Station plays, an Audio input goes live. */
  setPlaying: (nodeId: string, playing: boolean) => Promise<void>;
  setVolume: (nodeId: string, volume: number) => void;
  /** Moves a Track or File to one of its album's or playlist's tracks and plays it. */
  playTrack: (nodeId: string, trackIndex: number) => Promise<void>;
  /** Seeks a Track or File, in seconds; live radio and inputs ignore it. */
  seek: (nodeId: string, position: number) => void;
  /** Stores where a Track or File is now as its cue point. */
  setCue: (nodeId: string) => void;
  /** Seeks a Track or File to its cue point, once one is set. */
  jumpToCue: (nodeId: string) => void;
  toggleMasterMute: () => void;
  toggleMute: (nodeId: string) => void;
  /** Resolves once the pending commit batch and its write end. */
  whenSettled: () => Promise<void>;
};

type NodePlaybackOptions = Partial<
  Omit<NodeEngineOptions, "commitTrack" | "masterVolume">
> & {
  /** Calls back after another tab writes the sessions; returns a stop. */
  otherTabWrites?: (listener: () => void) => () => void;
  store?: NodeStore;
};

/** A source's own level: a Station's, Track's, File's or Audio input's. */
type SourceData = { volume: number; muted: boolean };

const reportNodeFailure =
  (message: string) =>
  (error: unknown): void => {
    captureError(error, {
      operation: "nodePlayback",
      surface: "ui",
      tags: { action: message, mode: "node" },
    });
  };

/** `value` as storage gives it back. */
const asStored = (value: unknown): unknown =>
  // oxlint-disable-next-line unicorn/prefer-structured-clone -- storage drops what is undefined, and structuredClone keeps it
  JSON.parse(JSON.stringify(value));

/** Whether two values store as the same JSON, in any key order. */
function isSameStored(a: unknown, b: unknown): boolean {
  return a === b || deepEquals(asStored(a), asStored(b));
}

/** Whether two stored patches match. Monitor is each tab's own Go live. */
function isSamePatch(a: NodeGraph, b: NodeGraph): boolean {
  return a === b || isSameStored(withMonitorsOff(a), withMonitorsOff(b));
}

/** `graph` with each Audio input's Monitor as in `local`, else off. */
function withMonitorsFrom(graph: NodeGraph, local: NodeGraph): NodeGraph {
  const monitors = new Map(
    local.nodes.flatMap((node) =>
      node.type === "deviceIn" ? [[node.id, node.data.strip.monitor]] : []
    )
  );
  let changed = false;
  const nodes = graph.nodes.map((node): GraphNode => {
    const monitor = monitors.get(node.id) ?? false;
    if (node.type !== "deviceIn" || node.data.strip.monitor === monitor) {
      return node;
    }
    changed = true;
    return {
      ...node,
      data: { ...node.data, strip: { ...node.data.strip, monitor } },
    };
  });
  return changed ? { ...graph, nodes } : graph;
}

function reportPatchConflict(): void {
  console.warn(
    "[NodePlayback] The patch changed in another tab during an edit here; this tab's edit was kept"
  );
  toast.warning(
    "This patch also changed in another tab. The edit made here replaced that change.",
    { id: "node-patch-conflict" }
  );
}

/**
 * A node whose data holds a source level: a Station, Track, File or Audio
 * input.
 */
function findSource(graph: NodeGraph | null, nodeId: string) {
  const node = graph?.nodes.find((entry) => entry.id === nodeId);
  return isRadioSourceNode(node) || node?.type === "deviceIn"
    ? node
    : undefined;
}

const openEngine = (options: NodeEngineOptions): NodeEngine => {
  if (!modes.createNodeEngine) {
    throw new Error("Node isn't loaded yet.");
  }
  return modes.createNodeEngine(options);
};

export function createNodePlayback({
  bypasses = nodeBypasses,
  otherTabWrites = subscribeToOtherTabSessionWrites,
  reportError = capturePlaybackActionError,
  resolveStream = resolveDjPlatformStreamUrl,
  sinkStatuses = nodeSinkStatuses,
  store = nodeStore,
}: NodePlaybackOptions = {}): NodePlayback {
  const unmutedVolumes = new Map<string, number>();
  let unmutedMasterVolume = 1;
  /** This activation's engine; none while Node is inactive. */
  let engine: NodeEngine | null = null;
  let modulation: ReturnType<typeof createModulationRuntime> | null = null;
  let active = false;
  const isReadOnly = () =>
    store.state.readOnlyVersion !== null ||
    getNodeSessionReadOnlyVersion() !== null;
  let observedGraph: NodeGraph | null = null;
  let subscription: { unsubscribe: () => void } | null = null;
  /** The stored patch as this tab last wrote, loaded or took it in. */
  let seenStoredGraph: NodeGraph | null = null;
  /** Another tab's patch, taken in: its reconcile writes nothing back. */
  let adoptedGraph: NodeGraph | null = null;
  let otherTabGeneration = 0;
  let stopOtherTabWrites: (() => void) | null = null;
  let batch: Promise<void> | null = null;

  const lanePlan = (nodeId: string) => engine?.plan.lanes.get(nodeId);

  /**
   * Moves a Track or File lane to another of its tracks, as one commit that
   * folds into the next undo step, while its source still holds `from`.
   */
  const commitTrack = (nodeId: string, from: Radio, radio: Radio) => {
    const source = findSource(store.state.graph, nodeId);
    if (!(
      active &&
      isRadioSourceNode(source) &&
      source.data.radio === from &&
      commitNodeGraph((graph) => setSourceRadio(graph, nodeId, radio), store)
    )) {
      return false;
    }
    applyPendingCommit();
    return true;
  };

  const createEngine = () =>
    openEngine({
      bypasses,
      commitTrack,
      masterVolume: () => getPlaybackSession("node")?.masterVolume ?? 1,
      reportError,
      resolveStream,
      sinkStatuses,
    });

  const disposeEngine = () => {
    modulation?.dispose();
    modulation = null;
    engine?.dispose();
    engine = null;
  };

  const persistence = createNodeSessionPersistence(
    reportNodeFailure("Could not save a patch change")
  );

  /** Writes `graph` with its derived channels in one session update. */
  const storePatch = (graph: NodeGraph, next: EnginePlan, cosmetic = false) => {
    const previousChannels = getPlaybackSession("node")?.channels ?? [];
    const channels = cosmetic
      ? previousChannels
      : deriveNodeChannels(next, previousChannels);
    if (graph !== adoptedGraph) {
      const write = (draft: PlaybackSessionRecord) => {
        draft.graph = graph;
        draft.channels = channels;
      };
      if (store.state.history.present === graph) {
        persistence.flush();
        updatePlaybackSession("node", write);
      } else {
        persistence.update(write);
      }
    } else if (isSameStored(channels, previousChannels)) {
      // Another tab's patch is stored, with these channels: writing it back
      // would only echo it to that tab.
      return;
    } else {
      persistence.flush();
      updatePlaybackSession("node", (draft) => {
        draft.channels = channels;
      });
    }
    seenStoredGraph = getPlaybackSession("node")?.graph ?? null;
  };

  /**
   * Compiles the current graph, writes it with its derived channels in one
   * session update, then applies it to the engine.
   */
  const reconcile = () => {
    const { graph } = store.state;
    observedGraph = graph;
    if (!(graph && engine) || isReadOnly()) {
      return;
    }
    const next = compiledPlan(graph);
    const cosmetic = next === engine.plan;
    storePatch(graph, next, cosmetic);
    if (cosmetic) {
      return;
    }
    // Undo and template loads change volumes too; mute restores the latest.
    for (const [laneId, lane] of next.lanes) {
      if (lane.volume > 0) {
        unmutedVolumes.set(laneId, lane.volume);
      }
    }
    engine.apply(next);
    modulation?.sync(graph, next);
  };

  /** Reconciles a commit not yet applied; a no-op once it has been. */
  const applyPendingCommit = () => {
    if (!active || store.state.graph === observedGraph) {
      return;
    }
    try {
      reconcile();
    } catch (error) {
      reportNodeFailure("Could not apply a patch change")(error);
    }
  };

  const onStoreChange = () => {
    if (!active || batch) {
      return;
    }
    if (store.state.graph === observedGraph) {
      if (store.state.history.present === observedGraph) {
        persistence.flush();
      }
      return;
    }
    batch = new Promise<void>((resolve) => {
      queueMicrotask(() => {
        batch = null;
        applyPendingCommit();
        resolve();
      });
    });
  };

  /** Lanes can commit again (a track change), so settle to empty, writes last. */
  const whenSettled = async (): Promise<void> => {
    await batch;
    await persistence.whenSettled();
    if (batch) {
      return whenSettled();
    }
  };

  /**
   * Takes another tab's newer patch in, unless this tab has an edit it
   * hasn't written yet or wrote one since: that edit is kept, and stored
   * over the other tab's, which a toast says. Each tab keeps its own
   * Monitors, as Go live is per tab.
   */
  const takeOtherTabPatch = (stored: NodeGraph, previous: NodeGraph | null) => {
    const local = store.state.graph;
    if (!local || isReadOnly()) {
      return;
    }
    const migration = openNodeGraph(stored);
    if (migration.status !== "ok") {
      return;
    }
    const latest = getPlaybackSession("node")?.graph;
    if (local !== observedGraph || !latest || !isSamePatch(latest, stored)) {
      reportPatchConflict();
      return;
    }
    const graph = withMonitorsFrom(migration.graph, local);
    adoptedGraph = graph;
    takeOtherTabNodeGraph(graph, previous, () => adoptNodeGraph(graph, store));
  };

  /**
   * Another tab wrote the sessions. A Node patch that changed is taken in
   * once the NAM models it holds are cached, so its amps load as they do
   * after a reload; a newer write supersedes one still loading.
   */
  const onOtherTabWrite = () => {
    const stored = getPlaybackSession("node")?.graph ?? null;
    if (!(active && stored) || stored === seenStoredGraph) {
      return;
    }
    const previous = seenStoredGraph;
    seenStoredGraph = stored;
    if (previous && isSamePatch(previous, stored)) {
      return;
    }
    otherTabGeneration += 1;
    const generation = otherTabGeneration;
    hydrateNodeGraphNamModels([stored])
      .then(() => {
        if (active && generation === otherTabGeneration) {
          takeOtherTabPatch(stored, previous);
        }
      })
      .catch(reportNodeFailure("Could not take in another tab's patch"));
  };

  const flushBeforeLeave = () => {
    applyPendingCommit();
    persistence.flush();
  };
  const flushWhenHidden = () => {
    if (globalThis.document?.hidden) {
      flushBeforeLeave();
    }
  };

  const stopListening = () => {
    persistence.flush();
    globalThis.removeEventListener?.("pagehide", flushBeforeLeave);
    globalThis.document?.removeEventListener(
      "visibilitychange",
      flushWhenHidden
    );
    active = false;
    subscription?.unsubscribe();
    subscription = null;
    stopOtherTabWrites?.();
    stopOtherTabWrites = null;
    otherTabGeneration += 1;
  };

  const updateSource = (
    nodeId: string,
    update: (data: SourceData) => Partial<SourceData>
  ) => {
    commitNodeGraph(
      (graph) => ({
        ...graph,
        nodes: graph.nodes.map((node): GraphNode => {
          if (node.id !== nodeId) {
            return node;
          }
          if (isRadioSourceNode(node)) {
            return {
              ...node,
              data: { ...node.data, ...update(node.data) },
            } as GraphNode;
          }
          if (node.type === "deviceIn") {
            return { ...node, data: { ...node.data, ...update(node.data) } };
          }
          return node;
        }),
      }),
      store
    );
  };

  const setVolume = (nodeId: string, volume: number) => {
    if (volume > 0) {
      unmutedVolumes.set(nodeId, volume);
    }
    updateSource(nodeId, ({ muted }) => ({
      muted: volume > 0 ? false : muted,
      volume,
    }));
  };

  const setMasterVolume = (volume: number) => {
    if (isReadOnly()) {
      return;
    }
    if (volume > 0) {
      unmutedMasterVolume = volume;
    }
    persistence.update(
      (draft) => {
        draft.masterVolume = volume;
      },
      () => {
        engine?.masterVolumeChanged();
      }
    );
  };

  /**
   * A Go live that didn't go live, e.g. a cancelled picker or a denied mic,
   * turns its Monitor back off.
   */
  const resetFailedMonitor = (nodeId: string) => {
    const runtime = getPlaybackChannelRuntime(laneChannelId(nodeId));
    const node = store.state.graph?.nodes.find((entry) => entry.id === nodeId);
    if (
      node?.type !== "deviceIn" ||
      !node.data.strip.monitor ||
      runtime.isPlaying ||
      runtime.isLoading
    ) {
      return;
    }
    commitNodeGraph(
      (graph) => setSourceStrip(graph, nodeId, { monitor: false }),
      store,
      "rebase"
    );
  };

  const setPlaying = async (nodeId: string, playing: boolean) => {
    if (lanePlan(nodeId)?.source.kind === "device") {
      // Monitor follows Go live, and no undo step toggles a mic.
      commitNodeGraph(
        (graph) => setSourceStrip(graph, nodeId, { monitor: playing }),
        store,
        "rebase"
      );
    }
    if (!playing) {
      setPlaybackChannelRuntime(laneChannelId(nodeId), () => ({ error: null }));
      engine?.pause(nodeId);
      return;
    }
    if (!engine || isReadOnly()) {
      return;
    }
    if ((await engine.play(nodeId)) !== "cancelled") {
      resetFailedMonitor(nodeId);
    }
  };

  return {
    async activate() {
      await playbackSessionsCollection.stateWhenReady();
      const session = getPlaybackSession("node");
      if (!session) {
        throw new Error("Node playback session is not ready");
      }
      stopListening();
      disposeEngine();
      const migration = openNodeGraph(
        session.graph ?? buildNodeGraphFromTemplate("starter")
      );
      loadNodeGraphMigration(
        migration.status === "ok"
          ? { ...migration, graph: withMonitorsOff(migration.graph) }
          : migration,
        store
      );
      observedGraph = store.state.graph;
      seenStoredGraph = session.graph ?? null;
      adoptedGraph = null;
      engine = createEngine();
      modulation = createModulationRuntime({
        engine,
        getWorkletProcessorUrl: () => modulationWorkletUrl,
        ...engine.modulation,
      });
      active = true;
      subscription = store.subscribe(onStoreChange);
      globalThis.addEventListener?.("pagehide", flushBeforeLeave);
      globalThis.document?.addEventListener(
        "visibilitychange",
        flushWhenHidden
      );
      stopOtherTabWrites = otherTabWrites(onOtherTabWrite);
      if (migration.status !== "ok") {
        return;
      }
      try {
        reconcile();
      } catch (error) {
        // The manager reports this mode inactive: release the lanes made
        // before the failing one.
        stopListening();
        disposeEngine();
        throw error;
      }
      if (session.masterVolume > 0) {
        unmutedMasterVolume = session.masterVolume;
      }
      for (const node of store.state.graph?.nodes ?? []) {
        if (
          (isRadioSourceNode(node) || node.type === "deviceIn") &&
          node.data.volume > 0
        ) {
          unmutedVolumes.set(node.id, node.data.volume);
        }
      }
    },
    // oxlint-disable-next-line typescript/require-await -- What it throws has to reach the caller's `catch`.
    async deactivate() {
      persistence.flush();
      // A commit still queued in this tick's batch would be dropped once
      // listening stops; persist it so the next activation loads it.
      const pendingGraph = store.state.graph;
      if (active && pendingGraph && pendingGraph !== observedGraph) {
        const previousChannels = getPlaybackSession("node")?.channels ?? [];
        updatePlaybackSession("node", (draft) => {
          draft.graph = pendingGraph;
          draft.channels = deriveNodeChannels(
            compiledPlan(pendingGraph),
            previousChannels
          );
        });
      }
      stopListening();
      observedGraph = null;
      disposeEngine();
    },
    flush() {
      applyPendingCommit();
      persistence.flush();
    },
    jumpToCue(nodeId) {
      const node = findSource(store.state.graph, nodeId);
      const cue = node && "cue" in node.data.strip ? node.data.strip.cue : null;
      if (lanePlan(nodeId)?.transport && cue !== null) {
        engine?.seek(nodeId, cue);
      }
    },
    masterVolumeChanged: () => engine?.masterVolumeChanged(),
    pauseAll() {
      engine?.pauseAll();
    },
    async playAll() {
      if (engine && !isReadOnly()) {
        await engine.playAll();
      }
    },
    async playTrack(nodeId, trackIndex) {
      const source = findSource(store.state.graph, nodeId);
      if (active && engine && isRadioSourceNode(source)) {
        await engine.playTrack(nodeId, trackIndex);
      }
    },
    retryOutputDevice(nodeId) {
      applyPendingCommit();
      engine?.retryOutputDevice(nodeId);
    },
    seek(nodeId, position) {
      if (lanePlan(nodeId)?.transport) {
        engine?.seek(nodeId, position);
      }
    },
    setCue(nodeId) {
      const position = engine?.position(nodeId);
      if (
        !lanePlan(nodeId)?.transport ||
        position === undefined ||
        !Number.isFinite(position)
      ) {
        return;
      }
      commitNodeGraph(
        (graph) =>
          setSourceStrip(graph, nodeId, { cue: Math.max(0, position) }),
        store,
        "snapshot"
      );
    },
    setMasterVolume,
    setPlaying,
    setVolume,
    toggleMasterMute() {
      const volume = getPlaybackSession("node")?.masterVolume ?? 1;
      if (volume > 0) {
        unmutedMasterVolume = volume;
        setMasterVolume(0);
        return;
      }
      setMasterVolume(unmutedMasterVolume);
    },
    toggleMute(nodeId) {
      const source = findSource(store.state.graph, nodeId);
      if (!source) {
        return;
      }
      const { muted, volume } = source.data;
      if (volume === 0) {
        setVolume(nodeId, unmutedVolumes.get(nodeId) ?? 1);
        return;
      }
      updateSource(nodeId, () => ({ muted: !muted }));
    },
    whenSettled,
  };
}

let instance: NodePlayback | undefined;

export function getNodePlayback(): NodePlayback {
  instance ??= createNodePlayback();
  return instance;
}
