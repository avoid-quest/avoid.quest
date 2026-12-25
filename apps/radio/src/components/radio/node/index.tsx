/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */

import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  ScrollArea,
  useDefaultLayout,
  useIsMobile,
} from "@avoid.quest/ui";
import type { ResizablePanelHandle } from "@avoid.quest/ui";
import { Suspense, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { ClientOnly } from "@/components/client-only";
import { LazyBoundary, lazyWithRetry } from "@/components/lazy-recovery";
import type { Radio } from "@/lib/audio";
import { getBrowserStorage } from "@/lib/browser-storage";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { useMediaSession } from "@/lib/hooks/use-media-session";
import { useNodeMidi } from "@/lib/hooks/use-node-midi";
import { useNodeSources } from "@/lib/hooks/use-node-session";
import { useAllRadios } from "@/lib/hooks/use-radios";
import { removeNodesHealed } from "@/lib/node-graph/graph-edits";
import {
  commitNodeGraph,
  nodeStore,
  useNodeGraph,
  useNodeReadOnlyVersion,
} from "@/lib/node-graph/node-store";
import { templatePatch } from "@/lib/node-graph/palette";
import type { NodeTemplateId } from "@/lib/node-graph/templates";

import { RadioDialog } from "../../settings/radio-dialog";
import { ConfirmDeleteDialog } from "../confirm-delete-dialog";
import { NodeCanvasSkeleton } from "../radio-loading-skeleton";
import { NodeCanvasHint } from "./canvas-hint";
import { ConnectDialog } from "./connect-dialog";
import { NodeActionsProvider } from "./node-actions";
import type { NodeActions } from "./node-actions";
import type { PortDrop } from "./node-canvas";
import { NodeInspector, useNodeInspector } from "./node-inspector";
import { NodePalette, usePaletteShortcut } from "./node-palette";
import type { PaletteRequest } from "./node-palette";
import { NodeRack } from "./node-rack";
import { NodeToolbar, useUndoShortcuts } from "./node-toolbar";
import { RewireDialog } from "./rewire-dialog";
import { SourceSearchPopover } from "./source-search-popover";
import {
  invalidateSourceRequests,
  useNodeRadioManagement,
} from "./use-node-radio-management";

/**
 * React Flow stays in this lazy client chunk. The Worker build folds the
 * branch away, so no `@xyflow` code reaches the SSR bundle.
 */
const NodeCanvas = lazyWithRetry(() =>
  import.meta.env.SSR
    ? Promise.resolve({ default: () => null })
    : import("./node-canvas")
);

// The panes read it while they draw, which throws where site data is blocked.
const paneStorage = getBrowserStorage("localStorage") ?? {
  getItem: () => null,
  setItem: () => {},
};

/** As the `sideways` variant in app.css. */
const SIDEWAYS = "(min-width: 35rem) and (max-height: 30rem)";

/** Space toggles playback unless the key already activates something else. */
const SPACE_SHORTCUT_IGNORED_TARGETS =
  "input, textarea, select, button, a, summary, [role=slider], [role=menuitem], [role=option], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=combobox], [role=dialog], [role=menu], .react-flow__node, .react-flow__edge";

export function NodeRadios({ radios }: { radios?: Radio[] }) {
  const graph = useNodeGraph();
  const readOnlyVersion = useNodeReadOnlyVersion();
  const savedRadios = useAllRadios();
  const { pauseAll, playAll, playingCount, sources } = useNodeSources();
  const [reveal, setReveal] = useState<{ nodeId: string } | null>(null);
  const [palette, setPalette] = useState<PaletteRequest | null>(null);
  const [connectNodeId, setConnectNodeId] = useState<string | null>(null);
  const [rewireEdgeId, setRewireEdgeId] = useState<string | null>(null);
  const [fitRequest, setFitRequest] = useState(0);
  const [portDrop, setPortDrop] = useState<PortDrop | null>(null);
  const isNarrow = useIsMobile();
  const isSideways = useMediaQuery(SIDEWAYS);
  const isByFinger = useMediaQuery("(pointer: coarse)");
  // A phone on its side is as wide as a tablet, without its height.
  const isPhone = isNarrow || (isSideways && isByFinger);
  const inspectorPanel = useRef<ResizablePanelHandle | null>(null);
  const paneLayout = useDefaultLayout({
    id: "node-panes",
    onlySaveAfterUserInteractions: true,
    storage: paneStorage,
  });
  const inspector = useNodeInspector({
    isPhone,
    onInspect: () => inspectorPanel.current?.expand(),
  });
  useNodeMidi(graph);
  const management = useNodeRadioManagement({
    onStationAdded: (nodeId) => setReveal({ nodeId }),
    savedRadios: savedRadios.isReady ? savedRadios.data : undefined,
  });

  // Before the patch loads there is nothing to add to, and a request kept
  // until then would pop the palette open on its own.
  const openPalette = (request: PaletteRequest = {}) => {
    if (nodeStore.state.graph) {
      setPalette(request);
    }
  };
  usePaletteShortcut(openPalette);
  useUndoShortcuts();

  useEffect(() => () => invalidateSourceRequests(), []);

  /** Replaces the patch with a template, as one undo step, then fits it. */
  const loadTemplate = (template: NodeTemplateId) => {
    const saved = savedRadios.isReady ? savedRadios.data : [];
    invalidateSourceRequests();
    commitNodeGraph(
      (current) =>
        templatePatch(current, template, {
          saved,
          session: management.sessionRadios,
        }),
      nodeStore,
      "snapshot"
    );
    setReveal(null);
    setFitRequest((count) => count + 1);
  };

  const isAnyPlaying = playingCount > 0;
  const hasSources = sources.length > 0;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== " " ||
        event.repeat ||
        event.defaultPrevented ||
        !hasSources
      ) {
        return;
      }
      const { target } = event;
      if (
        target instanceof Element &&
        ((target instanceof HTMLElement && target.isContentEditable) ||
          target.closest(SPACE_SHORTCUT_IGNORED_TARGETS))
      ) {
        return;
      }
      event.preventDefault();
      if (isAnyPlaying) {
        pauseAll();
      } else {
        playAll();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [hasSources, isAnyPlaying, pauseAll, playAll]);

  useMediaSession({
    mode: "node",
    playingCount,
    radios: sources.map((source) => source.radio),
  });

  const actions: NodeActions = {
    fillSource: management.fillSource,
    fillStation: management.fillStation,
    fillStationFromUrl: management.fillStationFromUrl,
    handleDeleteRadio: management.handleDeleteRadio,
    handleEditRadio: management.handleEditRadio,
    handleSaveSessionRadio: management.handleSaveSessionRadio,
    handleToggleRadio: management.handleToggleRadio,
    inspectNode: inspector.inspect,
    radios: [...(radios ?? []), ...management.sessionRadios],
    removeNode: (nodeId) => {
      const current = nodeStore.state.graph;
      if (!current) {
        return;
      }
      const edit = removeNodesHealed(current, [nodeId]);
      if (!edit.ok) {
        toast(edit.message);
        return;
      }
      commitNodeGraph(() => edit.graph, nodeStore, "snapshot");
    },
    revealNode: (nodeId) => {
      setReveal({ nodeId });
    },
    saveDiscoveredStation: management.saveDiscoveredStation,
    selectDiscoveredForStation: management.selectDiscoveredForStation,
    swapEffect: (nodeId) => openPalette({ swap: nodeId }),
  };
  const handleCancelDelete = () => management.setDeleteConfirm(null);
  // A node placed where the user pointed is in view already; one placed in
  // a free spot may not be.
  const handlePaletteAdded = (nodeId: string, request: PaletteRequest) => {
    if (request.drop && request.from) {
      setPortDrop({ from: request.from, nodeId, y: request.drop.y });
    }
    if (!request.position) {
      setReveal({ nodeId });
    }
  };

  const canvas = (
    <div className="relative h-full min-h-0">
      {graph ? (
        <ClientOnly fallback={<NodeCanvasSkeleton />}>
          <LazyBoundary className="h-full" label="the patch canvas">
            <Suspense fallback={<NodeCanvasSkeleton />}>
              <NodeCanvas
                fitRequest={fitRequest}
                isPhone={isPhone}
                isSideways={isSideways}
                onFitHandled={() => setFitRequest(0)}
                onOpenConnect={setConnectNodeId}
                onOpenPalette={openPalette}
                onPortDropHandled={() => setPortDrop(null)}
                onRewire={setRewireEdgeId}
                portDrop={portDrop}
                reveal={reveal}
              />
            </Suspense>
          </LazyBoundary>
        </ClientOnly>
      ) : (
        <NodeCanvasSkeleton />
      )}
      {isPhone ? null : <NodeCanvasHint graph={graph} />}
    </div>
  );
  const rack = graph ? <NodeRack graph={graph} /> : null;

  if (readOnlyVersion !== null) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-md space-y-2" role="status">
          <h2 className="font-semibold">This patch is read-only</h2>
          <p className="text-muted-foreground text-sm">
            This patch uses a newer format (version {readOnlyVersion}). It is
            preserved on this device, but this app cannot edit or play it. Open
            it in the newer app, or use Single or DJ mode to keep listening.
          </p>
        </div>
      </div>
    );
  }

  return (
    <NodeActionsProvider value={actions}>
      <div className="flex h-full min-h-0 w-full flex-col">
        <div className="flex items-center gap-2 px-3 pt-3 pb-2">
          <SourceSearchPopover
            onLoad={management.addStation}
            radios={[...(radios ?? []), ...management.sessionRadios]}
          />
          <NodeToolbar
            isPhone={isPhone}
            onAdd={() => openPalette()}
            onLoadTemplate={loadTemplate}
            onRewire={setRewireEdgeId}
          />
        </div>
        {isPhone ? (
          <div className="min-h-0 flex-1">{canvas}</div>
        ) : (
          <ResizablePanelGroup
            className="border-border min-h-0 flex-1 border-t"
            {...paneLayout}
          >
            <ResizablePanel id="canvas" minSize="50">
              {canvas}
            </ResizablePanel>
            <ResizableHandle />
            <ResizablePanel
              collapsedSize={0}
              collapsible
              defaultSize={360}
              id="rack"
              maxSize="40"
              minSize={240}
              panelRef={inspectorPanel}
            >
              <ScrollArea className="h-full">
                {/* The selected FX's settings take the Rack's place. */}
                {inspector.nodeId ? (
                  <div className="w-0 min-w-full px-1.5 py-3">
                    <NodeInspector
                      nodeId={inspector.nodeId}
                      onClose={inspector.close}
                    />
                  </div>
                ) : (
                  <div className="flex w-0 min-w-full flex-col gap-2 px-1.5 py-3">
                    <h2 className="text-muted-foreground px-2.5 text-xs font-medium">
                      Rack
                    </h2>
                    {rack}
                  </div>
                )}
              </ScrollArea>
            </ResizablePanel>
          </ResizablePanelGroup>
        )}

        <NodePalette
          isPhone={isPhone}
          onAdded={handlePaletteAdded}
          onClose={() => setPalette(null)}
          onLoadTemplate={loadTemplate}
          radios={[...(radios ?? []), ...management.sessionRadios]}
          request={palette}
        />

        {isPhone ? (
          <NodeInspector
            isPhone
            nodeId={inspector.nodeId}
            onClose={inspector.close}
            open={inspector.open}
          />
        ) : null}

        <ConnectDialog
          nodeId={connectNodeId}
          onClose={() => setConnectNodeId(null)}
        />

        {rewireEdgeId ? (
          <RewireDialog
            edgeId={rewireEdgeId}
            key={rewireEdgeId}
            onClose={() => setRewireEdgeId(null)}
          />
        ) : null}

        <RadioDialog
          mode={management.dialogMode}
          onOpenChange={management.setDialogOpen}
          open={management.dialogOpen}
          radio={management.selectedRadio}
        />

        <ConfirmDeleteDialog
          onCancel={handleCancelDelete}
          onConfirm={management.confirmDelete}
          radio={management.deleteConfirm}
        />
      </div>
    </NodeActionsProvider>
  );
}
