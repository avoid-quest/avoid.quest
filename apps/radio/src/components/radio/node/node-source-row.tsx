/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { cn } from "@avoid.quest/ui";
import { AudioLinesIcon } from "lucide-react";
import type { ReactNode } from "react";

import { VolumeControl } from "@/components/audio/volume-control";
import type { Radio } from "@/lib/audio";
import { useHasEnteredViewport } from "@/lib/hooks/use-has-entered-viewport";
import { useRadioMetadata } from "@/lib/hooks/use-radio-metadata";
import { isSessionRadio } from "@/lib/hooks/use-session-radios";
import { showLine } from "@/lib/metadata/display";
import { laneChannelId } from "@/lib/node-graph/compile";
import { setDeviceParams } from "@/lib/node-graph/graph-edits";
import {
  commitNodeGraph,
  nodeStore,
  snapshotNodeGraph,
} from "@/lib/node-graph/node-store";
import type { NodeGraph } from "@/lib/node-graph/schema";
import {
  isLocalFileGone,
  isTrackRadio,
  trackSubtitle,
} from "@/lib/node-graph/sources";
import type { NodePlayback } from "@/lib/node-playback";
import { isDeviceInputMetadata } from "@/lib/platform-types";
import { usePlaybackChannelRuntimeView } from "@/lib/stores/playback-runtime-store";

import { InlineError } from "../inline-error";
import { SongLine } from "../song-line";
import { SourcePlayButton } from "../source-play-button";
import {
  StationRowSubtitle,
  StationRowText,
  stationLine,
  stationRowButtonOnlyClassName,
  stationRowClassName,
} from "../station-row";
import {
  FeedbackGuard,
  InputLiveBadge,
  InputLiveButton,
  useUnpluggedPause,
} from "./audio-input-controls";
import { useNodeActions } from "./node-actions";
import { isUnplugged, useNodeDevices } from "./use-node-devices";

/** What a Stage or Rack row drives on its lane. */
export type NodeLaneControls = Pick<
  NodePlayback,
  "setPlaying" | "setVolume" | "toggleMute"
>;

type NodeSourceRowProps = {
  nodeId: string;
  /** The lane's channel radio: a station, or an Audio input's device. */
  radio: Radio;
  volume: number;
  muted: boolean;
  controls: NodeLaneControls;
  /**
   * Set on an Audio input whose audio reaches an output: the feedback
   * guard shows, with its echo cancellation.
   */
  feedback?: { echoCancellation: boolean } | null;
  /** Trailing controls, e.g. the station menu. */
  actions?: ReactNode;
  /** The compact channel strip, under the row. */
  strip?: ReactNode;
  /** Shown under the row, e.g. the lane's FX. */
  children?: ReactNode;
};

/** What a source's lane does now. */
function useLaneState(nodeId: string) {
  const runtime = usePlaybackChannelRuntimeView(laneChannelId(nodeId));
  const isPlaying = runtime?.isPlaying ?? false;
  const isLoading = runtime?.isLoading ?? false;
  return {
    error: runtime?.error?.message?.trim(),
    isLive: isPlaying && !isLoading,
    isLoading,
    isPlaying,
  };
}

/** What an Audio input row says under its name. */
function inputSubtitle(permission: string, unplugged: boolean): string {
  if (permission === "denied") {
    return "Microphone blocked. Allow it in your browser settings.";
  }
  if (unplugged) {
    return "Unplugged: plug it back in or pick another";
  }
  return "Audio input";
}

/** An Audio input lane: Go live or Pause input, its device, Paused / Live, volume. */
function InputSourceRow({
  nodeId,
  radio,
  volume,
  muted,
  controls,
  feedback,
  actions,
  strip,
  children,
}: NodeSourceRowProps) {
  const { error, isLive, isLoading, isPlaying } = useLaneState(nodeId);
  const devices = useNodeDevices();
  const metadata = radio.platformMetadata;
  const deviceId = isDeviceInputMetadata(metadata) ? metadata.deviceId : null;
  const isDisplay =
    isDeviceInputMetadata(metadata) && metadata.capture === "display";
  const unplugged =
    !isDisplay && isUnplugged(deviceId, devices.inputs, devices.inputsListed);
  const denied = !isDisplay && devices.permissionState === "denied";
  useUnpluggedPause(unplugged, isPlaying, () => {
    void controls.setPlaying(nodeId, false);
  });

  return (
    <div
      className={cn(
        stationRowClassName,
        "flex-col items-stretch gap-1.5",
        isLive && "bg-muted/40"
      )}
      data-node-id={nodeId}
    >
      <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 sm:flex">
        <InputLiveButton
          compact
          disabled={!isPlaying && (denied || unplugged)}
          isLoading={isLoading}
          isPlaying={isPlaying}
          onToggle={() => {
            void controls.setPlaying(nodeId, !isPlaying);
          }}
          target={radio.name}
        />
        <div className="flex min-w-0 flex-1 overflow-hidden">
          <StationRowText
            indicator={<InputLiveBadge isLive={isLive} isLoading={isLoading} />}
            title={radio.name}
          >
            <StationRowSubtitle>
              {isDisplay
                ? "Shared tab audio"
                : inputSubtitle(devices.permissionState, unplugged)}
            </StationRowSubtitle>
          </StationRowText>
        </div>
        <VolumeControl
          className="col-span-2 col-start-2 row-start-2 w-full shrink-0 sm:w-28"
          isMuted={muted || volume === 0}
          onToggleMute={() => {
            controls.toggleMute(nodeId);
            snapshotNodeGraph();
          }}
          onVolumeChange={(next) => controls.setVolume(nodeId, next)}
          onVolumeCommit={() => snapshotNodeGraph()}
          target={radio.name}
          volume={volume}
        />
        {actions}
      </div>
      {strip ? <div className="pl-9">{strip}</div> : null}
      {feedback && !isDisplay ? (
        <FeedbackGuard
          echoCancellation={feedback.echoCancellation}
          onEchoCancellationChange={(echoCancellation) => {
            commitNodeGraph(
              (graph) => setDeviceParams(graph, nodeId, { echoCancellation }),
              nodeStore,
              "snapshot"
            );
          }}
        />
      ) : null}
      {children}
      {error && !denied && !unplugged ? (
        <InlineError>{error}</InlineError>
      ) : null}
    </div>
  );
}

/**
 * A Station lane: play, name and now playing, volume. Metadata polls only
 * while the lane plays.
 */
function StationSourceRow({
  nodeId,
  radio,
  volume,
  muted,
  controls,
  actions,
  strip,
  children,
}: NodeSourceRowProps) {
  const { error, isLive, isLoading, isPlaying } = useLaneState(nodeId);
  const { elementRef, hasEnteredViewport } =
    useHasEnteredViewport<HTMLDivElement>();
  // A Track or File has no now playing to fetch; its subtitle says where
  // it comes from.
  const isTrack = isTrackRadio(radio);
  const { metadata } = useRadioMetadata({
    enabled: !isTrack && (isPlaying || hasEnteredViewport),
    poll: isLive,
    radio,
  });

  return (
    <div
      className={cn(
        stationRowClassName,
        "flex-col items-stretch gap-1.5",
        isLive && "bg-muted/40",
        isSessionRadio(radio) && "border-l-session/40 border-l-2"
      )}
      data-node-id={nodeId}
      ref={elementRef}
    >
      <div>
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 sm:flex">
          <SourcePlayButton
            className="size-7 shrink-0"
            iconClassName="size-3.5"
            isLoading={isLoading}
            isPlaying={isPlaying}
            label={radio.name}
            onClick={() => {
              void controls.setPlaying(nodeId, !isPlaying);
            }}
            size="sm"
          />
          <div className="flex min-w-0 flex-1 overflow-hidden">
            <StationRowText
              indicator={
                isLive ? (
                  <AudioLinesIcon
                    aria-label="Playing"
                    className="size-3.5 shrink-0"
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An inline drawing, in the colour of the text.
                    role="img"
                  />
                ) : null
              }
              title={radio.name}
            >
              <StationRowSubtitle>
                {isTrack
                  ? showLine(metadata) || trackSubtitle(radio)
                  : stationLine(radio, metadata)}
              </StationRowSubtitle>
            </StationRowText>
          </div>
          <VolumeControl
            className="col-span-2 col-start-2 row-start-2 w-full shrink-0 sm:w-28"
            isMuted={muted || volume === 0}
            onToggleMute={() => {
              controls.toggleMute(nodeId);
              snapshotNodeGraph();
            }}
            onVolumeChange={(next) => controls.setVolume(nodeId, next)}
            onVolumeCommit={() => snapshotNodeGraph()}
            target={radio.name}
            volume={volume}
          />
          {actions}
        </div>
        <SongLine
          className="mt-1.5 pl-9"
          place={laneChannelId(nodeId)}
          radio={radio}
        />
      </div>
      {strip ? <div className="pl-9">{strip}</div> : null}
      {children}
      {error ? <InlineError>{error}</InlineError> : null}
    </div>
  );
}

/**
 * One source lane as a station row, plus whatever the view adds (a menu,
 * its compact channel strip, FX chips): a Station with play, name, now
 * playing and volume (a Track or File with where it comes from instead of
 * now playing), or an Audio input with Go live, its device, Paused / Live and
 * volume. Live state comes from the runtime store by lane channel, as on
 * the canvas node.
 */
export function NodeSourceRow(props: NodeSourceRowProps) {
  return isDeviceInputMetadata(props.radio.platformMetadata) ? (
    <InputSourceRow {...props} />
  ) : (
    <StationSourceRow {...props} />
  );
}

/** Files from an earlier page whose picked file is gone until picked again. */
export function repickFiles(
  graph: NodeGraph | null
): { id: string; radio: Radio }[] {
  return (graph?.nodes ?? []).flatMap((node) =>
    node.type === "file" && node.data.radio && isLocalFileGone(node.data.radio)
      ? [{ id: node.id, radio: node.data.radio }]
      : []
  );
}

/**
 * A local file from an earlier page has no lane until it is picked again:
 * the row shows its File on the Patch, where the file form is.
 */
export function RepickFileRow({
  nodeId,
  radio,
  inspect = false,
}: {
  nodeId: string;
  radio: Radio;
  inspect?: boolean;
}) {
  const actions = useNodeActions();
  return (
    <li>
      {/* oxlint-disable-next-line jsx-a11y/control-has-associated-label -- StationRowText writes its name. */}
      <button
        className={cn(stationRowButtonOnlyClassName, "opacity-60")}
        onClick={() =>
          inspect ? actions.inspectNode(nodeId) : actions.revealNode(nodeId)
        }
        type="button"
      >
        <StationRowText title={radio.name}>
          <StationRowSubtitle>
            Pick the file again on its File.
          </StationRowSubtitle>
        </StationRowText>
      </button>
    </li>
  );
}
