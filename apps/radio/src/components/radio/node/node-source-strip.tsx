import { Button, cn } from "@avoid.quest/ui";
import { useSelector } from "@tanstack/react-store";
import { SlidersHorizontalIcon } from "lucide-react";

import type { Radio } from "@/lib/audio";
import { isSinkIdSupported } from "@/lib/audio/utils";
import { useRadioMetadata } from "@/lib/hooks/use-radio-metadata";
import { useAudioSettings } from "@/lib/hooks/use-settings";
import { laneChannelId } from "@/lib/node-graph/compile";
import { compiledPlan } from "@/lib/node-graph/compiled-plan";
import { setDeviceParams, setSourceStrip } from "@/lib/node-graph/graph-edits";
import type { StripParams } from "@/lib/node-graph/graph-edits";
import {
  commitNodeGraph,
  nodeStore,
  snapshotNodeGraph,
} from "@/lib/node-graph/node-store";
import type { NodeStore } from "@/lib/node-graph/node-store";
import type {
  SourceStrip as SourceStripData,
  StripSourceNode,
} from "@/lib/node-graph/schema";
import { getNodePlayback } from "@/lib/node-playback";
import { isRadioBrowserMetadata } from "@/lib/platform-types";
import { streamFormatOf } from "@/lib/source-strip";
import { usePlaybackChannelRuntimeView } from "@/lib/stores/playback-runtime-store";

import { useReleaseStep } from "./module-frame";
import { CompactSourceStrip, SourceStrip } from "./source-strip";
import type { StationDetails } from "./source-strip";
import { isUnplugged, useNodeDevices } from "./use-node-devices";

function useSoloedOut(nodeId: string, store: NodeStore): boolean {
  return useSelector(
    store,
    ({ graph }) =>
      graph !== null && compiledPlan(graph).soloedOut.sources.has(nodeId)
  );
}

function useLaneRuntime(nodeId: string) {
  return usePlaybackChannelRuntimeView(laneChannelId(nodeId));
}

function commitStrip(
  nodeId: string,
  patch: StripParams,
  store: NodeStore,
  step: boolean
) {
  commitNodeGraph(
    (graph) => setSourceStrip(graph, nodeId, patch),
    store,
    step ? "snapshot" : undefined
  );
}

export function NodeCompactStrip({
  nodeId,
  target,
  strip,
  muted,
  onInspect,
  onToggleMute,
  className,
  store = nodeStore,
}: {
  nodeId: string;
  target: string;
  strip: SourceStripData;
  muted: boolean;
  onInspect?: () => void;
  onToggleMute?: () => void;
  className?: string;
  store?: NodeStore;
}) {
  const runtime = useLaneRuntime(nodeId);
  const soloedOut = useSoloedOut(nodeId, store);
  const release = useReleaseStep(() => snapshotNodeGraph(store));
  return (
    <div
      className={cn("flex min-w-0 items-center gap-1", className)}
      {...release}
    >
      <CompactSourceStrip
        className="flex-1"
        muted={muted}
        onPanChange={(pan) => commitStrip(nodeId, { pan }, store, false)}
        onToggleMute={() => {
          if (onToggleMute) {
            onToggleMute();
          } else {
            getNodePlayback().toggleMute(nodeId);
          }
          snapshotNodeGraph(store);
        }}
        onToggleSolo={() =>
          commitStrip(nodeId, { solo: !strip.solo }, store, true)
        }
        pan={strip.pan}
        showMute={false}
        solo={strip.solo}
        soloedOut={soloedOut}
        soundId={runtime?.soundId ?? null}
        target={target}
      />
      {onInspect ? (
        <Button
          aria-label={`Channel strip of ${target}`}
          className="shrink-0"
          data-inspect-node={nodeId}
          onClick={onInspect}
          size="icon-xs"
          title="Channel strip: trim, speed, seek and more"
          tone="muted"
          variant="ghost"
        >
          <SlidersHorizontalIcon className="size-3.5" />
        </Button>
      ) : null}
    </div>
  );
}

function useStationDetails(
  radio: Radio | null,
  nodeId: string
): StationDetails | undefined {
  const runtime = useLaneRuntime(nodeId);
  const isPlaying = runtime?.isPlaying ?? false;
  const { metadata } = useRadioMetadata({
    enabled: radio !== null && isPlaying,
    poll: isPlaying && !runtime?.isLoading,
    radio,
  });
  if (!radio) {
    return undefined;
  }
  const listed = isRadioBrowserMetadata(radio.platformMetadata)
    ? radio.platformMetadata
    : null;
  return {
    bitrate: metadata?.bitrate ?? listed?.bitrate ?? null,
    codec: listed?.codec ?? null,
    format: streamFormatOf(radio, radio.streamUrl),
    isBuffering: runtime?.isBuffering ?? false,
    isPlaying,
  };
}

export function NodeSourceStripPanel({
  node,
  target,
  store = nodeStore,
  showInputControls = true,
}: {
  node: StripSourceNode;
  target: string;
  store?: NodeStore;
  showInputControls?: boolean;
}) {
  const playback = getNodePlayback();
  const runtime = useLaneRuntime(node.id);
  const soloedOut = useSoloedOut(node.id, store);
  const audioSettings = useAudioSettings();
  const devices = useNodeDevices({
    enabled: node.type === "deviceIn" && showInputControls,
  });
  const radio: Radio | null = node.type === "deviceIn" ? null : node.data.radio;
  const station = useStationDetails(
    node.type === "station" ? radio : null,
    node.id
  );
  const soundId = runtime?.soundId ?? null;
  const isPlaying = runtime?.isPlaying ?? false;
  const deviceCommit = (patch: Parameters<typeof setDeviceParams>[2]) => {
    commitNodeGraph(
      (graph) => setDeviceParams(graph, node.id, patch),
      store,
      "snapshot"
    );
  };

  return (
    <SourceStrip
      input={
        node.type === "deviceIn" && showInputControls
          ? {
              canGoLive:
                node.data.deviceId !== null &&
                devices.permissionState !== "denied" &&
                !isUnplugged(
                  node.data.deviceId,
                  devices.inputs,
                  devices.inputsListed
                ),
              channelSelection: node.data.channelSelection,
              echoCancellation: node.data.echoCancellation,
              isLoading: runtime?.isLoading ?? false,
              isPlaying,
              onChannelsChange: (channelSelection) =>
                deviceCommit({ channelSelection }),
              onEchoCancellationChange: (echoCancellation) =>
                deviceCommit({ echoCancellation }),
              onToggleLive: () => {
                void playback.setPlaying(node.id, !isPlaying);
              },
              strip: node.data.strip,
            }
          : undefined
      }
      key={node.id}
      kind={node.type}
      media={
        node.type === "platform" || node.type === "file"
          ? {
              canCueListen:
                Boolean(audioSettings.cueOutputId) && isSinkIdSupported(),
              onJumpToCue: () => playback.jumpToCue(node.id),
              onSeek: (position) => playback.seek(node.id, position),
              onSetCue: () => playback.setCue(node.id),
              soundId,
              strip: node.data.strip,
            }
          : undefined
      }
      muted={node.data.muted}
      onStripChange={(patch) => commitStrip(node.id, patch, store, false)}
      onToggleMute={() => {
        playback.toggleMute(node.id);
        snapshotNodeGraph(store);
      }}
      showMute={node.type !== "deviceIn" || showInputControls}
      soloedOut={soloedOut}
      soundId={soundId}
      station={station}
      strip={node.data.strip}
      target={target}
    />
  );
}
