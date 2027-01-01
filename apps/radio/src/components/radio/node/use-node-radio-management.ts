import { useSelector } from "@tanstack/react-store";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import { whyNotSaved } from "@/lib/browser-storage";
import { detectPlatformFromUrl } from "@/lib/external-url/detect";
import { createDiscoveredStationActions } from "@/lib/hooks/use-discovered-station-actions";
import { deleteRadio } from "@/lib/hooks/use-radios";
import {
  isSessionRadio,
  removeSessionRadio,
  useSessionRadios,
} from "@/lib/hooks/use-session-radios";
import { laneChannelId } from "@/lib/node-graph/compile";
import {
  addStationNode,
  findStationNodes,
  removeNodes,
  setSourceRadio,
  setStationRadio,
  setStationsEnabled,
  syncStationSnapshots,
} from "@/lib/node-graph/graph-edits";
import {
  commitNodeGraph,
  getRetainedNodeGraphs,
  nodeStore,
} from "@/lib/node-graph/node-store";
import type { NodeStore } from "@/lib/node-graph/node-store";
import { isRadioSourceNode } from "@/lib/node-graph/schema";
import type { GraphNode } from "@/lib/node-graph/schema";
import { getNodePlayback } from "@/lib/node-playback";
import type { NodePlayback } from "@/lib/node-playback";
import { loadSourceUrl, loadStreamStation } from "@/lib/node-source-loaders";
import type { NodeSourceLoaderDependencies } from "@/lib/node-source-loaders";
import { findLiveStation } from "@/lib/stations/external-station-workflow";
import { getPlaybackChannelRuntime } from "@/lib/stores/playback-runtime-store";

type StationPlayback = Pick<NodePlayback, "flush" | "setPlaying">;

type SourceRequest = { source: string };
type SourceRequests = {
  generation: number;
  requests: Map<string, SourceRequest>;
};
const sourceRequests = new WeakMap<NodeStore, SourceRequests>();

function sourceOf(node: GraphNode | undefined): string {
  if (!node) {
    return "";
  }
  if (isRadioSourceNode(node)) {
    const { radio } = node.data;
    return JSON.stringify([node.type, radio?.id ?? null, radio?.streamUrl]);
  }
  if (node.type === "deviceIn") {
    const { capture, deviceId, sourceUrl } = node.data;
    return JSON.stringify([node.type, deviceId, capture, sourceUrl]);
  }
  return node.type;
}

function requestsFor(store: NodeStore): SourceRequests {
  const existing = sourceRequests.get(store);
  if (existing) {
    return existing;
  }
  const state: SourceRequests = { generation: 0, requests: new Map() };
  sourceRequests.set(store, state);
  let previous = store.state;
  store.subscribe(() => {
    const next = store.state;
    if (next.graph !== previous.graph) {
      const retained = new Set(
        previous.graph?.nodes.flatMap((node) => [node, node.data])
      );
      if (
        next.graph?.nodes.some(
          (node) => retained.has(node) || retained.has(node.data)
        )
      ) {
        const restored = getRetainedNodeGraphs(previous).has(next.graph);
        const nodes = new Map(next.graph.nodes.map((node) => [node.id, node]));
        for (const [id, request] of state.requests) {
          const node = nodes.get(id);
          const source = sourceOf(node);
          if (!node || (restored && source !== request.source)) {
            state.requests.delete(id);
          } else {
            request.source = source;
          }
        }
      } else {
        state.generation += 1;
        state.requests.clear();
      }
    }
    previous = next;
  });
  return state;
}

export function invalidateSourceRequests(store: NodeStore = nodeStore): void {
  const state = requestsFor(store);
  state.generation += 1;
  state.requests.clear();
}

export function beginSourceRequest(
  nodeId: string,
  signal?: AbortSignal,
  store: NodeStore = nodeStore
): () => boolean {
  const state = requestsFor(store);
  const { generation } = state;
  const request: SourceRequest = {
    source: sourceOf(
      store.state.graph?.nodes.find((node) => node.id === nodeId)
    ),
  };
  state.requests.set(nodeId, request);
  return () =>
    state.generation === generation &&
    state.requests.get(nodeId) === request &&
    !signal?.aborted;
}

type UseNodeRadioManagementOptions = {
  savedRadios?: Radio[];
  store?: NodeStore;
  playback?: StationPlayback;
  onStationAdded?: (nodeId: string) => void;
  loaders?: NodeSourceLoaderDependencies;
};

export function useNodeRadioManagement({
  savedRadios,
  store = nodeStore,
  playback = getNodePlayback(),
  onStationAdded,
  loaders,
}: UseNodeRadioManagementOptions = {}) {
  const sessionRadios = useSessionRadios();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"create" | "edit">("create");
  const [selectedRadio, setSelectedRadio] = useState<Radio | undefined>();
  const [deleteConfirm, setDeleteConfirm] = useState<Radio | null>(null);
  const hiddenWhilePlaying = useRef(new Set<string>());

  const hasGraph = useSelector(store, (state) => state.graph !== null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the patch, whose copies of stations follow an edit, a hide or a save of theirs elsewhere
  useEffect(() => {
    if (!(hasGraph && savedRadios)) {
      return;
    }
    const live = [...savedRadios, ...sessionRadios];
    commitNodeGraph(
      (current) =>
        syncStationSnapshots(current, (radio) => findLiveStation(live, radio)),
      store,
      "rebase"
    );
  }, [hasGraph, savedRadios, sessionRadios, store]);

  const startStation = async (nodeId: string) => {
    playback.flush();
    if (!getPlaybackChannelRuntime(laneChannelId(nodeId)).isPlaying) {
      await playback.setPlaying(nodeId, true);
    }
  };

  const addStation = async (
    radio: Radio,
    { isPaused = false }: { isPaused?: boolean } = {}
  ) => {
    let nodeId: string | null = null;
    commitNodeGraph(
      (current) => {
        const { graph, nodeId: added } = addStationNode(current, radio);
        nodeId = added;
        return graph;
      },
      store,
      "snapshot"
    );
    if (nodeId) {
      onStationAdded?.(nodeId);
      if (!isPaused) {
        await startStation(nodeId);
      }
    }
    return nodeId;
  };

  const fillStation = async (
    nodeId: string,
    radio: Radio,
    isCurrent = beginSourceRequest(nodeId, undefined, store)
  ) => {
    if (!isCurrent()) {
      return;
    }
    const committed = commitNodeGraph(
      (current) => setStationRadio(current, nodeId, radio),
      store,
      "snapshot"
    );
    if (committed && radio.platformMetadata?.platform !== "device-input") {
      await startStation(nodeId);
    }
  };

  const fillSource = async (
    nodeId: string,
    radio: Radio,
    isCurrent = beginSourceRequest(nodeId, undefined, store)
  ) => {
    if (!isCurrent()) {
      return;
    }
    const committed = commitNodeGraph(
      (current) => setSourceRadio(current, nodeId, radio),
      store,
      "snapshot"
    );
    if (committed && radio.platformMetadata?.platform !== "device-input") {
      await startStation(nodeId);
    }
  };

  const fillStationFromUrl = async (
    nodeId: string,
    url: string,
    isCurrent = beginSourceRequest(nodeId, undefined, store)
  ): Promise<string | null> => {
    const loaded = detectPlatformFromUrl(url)
      ? await loadSourceUrl(url, loaders)
      : await loadStreamStation(url, { ...loaders, isCurrent });
    if (!isCurrent()) {
      return null;
    }
    if ("error" in loaded) {
      return loaded.error;
    }
    await fillSource(nodeId, loaded.radio, isCurrent);
    return null;
  };

  const { saveDiscoveredStation, selectDiscoveredStation } =
    createDiscoveredStationActions(async (radio) => {
      await addStation(radio);
    });

  const selectDiscoveredForStation = (nodeId: string, radio: Radio) => {
    const isCurrent = beginSourceRequest(nodeId, undefined, store);
    selectDiscoveredStation(radio, (resolved) =>
      fillStation(nodeId, resolved, isCurrent)
    );
  };

  const removeStations = (radio: Radio) => {
    const ids = store.state.graph
      ? findStationNodes(store.state.graph, radio).map((node) => node.id)
      : [];
    if (ids.length > 0) {
      commitNodeGraph(
        (current) => removeNodes(current, ids),
        store,
        "snapshot"
      );
    }
  };

  const handleEditRadio = (radio: Radio) => {
    setDialogMode("edit");
    setSelectedRadio(radio);
    setDialogOpen(true);
  };

  const handleDeleteRadio = (radio: Radio) => {
    if (isSessionRadio(radio)) {
      if (radio.id) {
        removeSessionRadio(radio.id);
        removeStations(radio);
      }
      return;
    }
    setDeleteConfirm(radio);
  };

  const handleSaveSessionRadio = (radio: Radio) => {
    saveDiscoveredStation(radio);
  };

  const handleToggleRadio = async (radio: Radio, enabled: boolean) => {
    const nodes = store.state.graph
      ? findStationNodes(store.state.graph, radio)
      : [];
    if (nodes.length === 0) {
      return;
    }
    const resume: string[] = [];
    for (const node of nodes) {
      if (
        !enabled &&
        getPlaybackChannelRuntime(laneChannelId(node.id)).isPlaying
      ) {
        hiddenWhilePlaying.current.add(node.id);
      }
      if (enabled && hiddenWhilePlaying.current.delete(node.id)) {
        resume.push(node.id);
      }
    }
    commitNodeGraph(
      (current) =>
        setStationsEnabled(
          current,
          nodes.map((node) => node.id),
          enabled
        ),
      store,
      "rebase"
    );
    await Promise.all(resume.map((nodeId) => startStation(nodeId)));
  };

  const confirmDelete = () => {
    if (!deleteConfirm?.id) {
      return;
    }

    try {
      deleteRadio(String(deleteConfirm.id));
      removeStations(deleteConfirm);
      toast.success(`Deleted "${deleteConfirm.name}"`);
      setDeleteConfirm(null);
    } catch (error) {
      toast.error(whyNotSaved(error, "Couldn't delete station"));
    }
  };

  return {
    addStation,
    confirmDelete,
    deleteConfirm,
    dialogMode,
    dialogOpen,
    fillSource,
    fillStation,
    fillStationFromUrl,
    handleDeleteRadio,
    handleEditRadio,
    handleSaveSessionRadio,
    handleToggleRadio,
    saveDiscoveredStation,
    selectDiscoveredForStation,
    selectDiscoveredStation,
    selectedRadio,
    sessionRadios,
    setDeleteConfirm,
    setDialogOpen,
  };
}

export type NodeRadioManagement = ReturnType<typeof useNodeRadioManagement>;
