import {
  AudioKnob,
  Button,
  cn,
  LevelMeter,
  Switch,
  Toggle,
} from "@avoid.quest/ui";
import {
  HeadphonesIcon,
  MapPinIcon,
  Repeat1Icon,
  SkipBackIcon,
} from "lucide-react";
import { useId, useRef } from "react";

import type { ChannelSelection } from "@/lib/audio";
import { useThrottledParam } from "@/lib/hooks/use-throttled-param";
import { useTrackProgress } from "@/lib/hooks/use-track-progress";
import { STRIP_SPEED, STRIP_TRIM_DB } from "@/lib/node-graph/schema";
import type {
  InputStrip,
  MediaStrip,
  SourceStrip as SourceStripData,
} from "@/lib/node-graph/schema";
import { levelReader } from "@/lib/player/level";

import { ChannelSlider } from "../dj/shared/channel-slider";
import { formatPan, formatSpeed, formatTime } from "../dj/shared/format-utils";
import { SeekableProgress } from "../seekable-progress";
import { InputChannelSelect, InputLiveButton } from "./audio-input-controls";
import { useNodeVisibility } from "./use-node-visibility";

export type StripKind = "station" | "platform" | "file" | "deviceIn";

export type StripControl =
  | "meter"
  | "trim"
  | "pan"
  | "mute"
  | "solo"
  | "speed"
  | "keyLock"
  | "seek"
  | "loop"
  | "cue"
  | "cueListen"
  | "buffering"
  | "format"
  | "bitrate"
  | "codec"
  | "monitor"
  | "channels"
  | "echoCancellation";

const COMMON_CONTROLS = ["meter", "trim", "pan", "mute", "solo"] as const;

const MEDIA_CONTROLS = [
  ...COMMON_CONTROLS,
  "speed",
  "keyLock",
  "seek",
  "loop",
  "cue",
  "cueListen",
] as const;

export const STRIP_CONTROLS: Record<StripKind, readonly StripControl[]> = {
  deviceIn: [...COMMON_CONTROLS, "monitor", "channels", "echoCancellation"],
  file: MEDIA_CONTROLS,
  platform: MEDIA_CONTROLS,
  station: [...COMMON_CONTROLS, "buffering", "format", "bitrate", "codec"],
};

export function hasStripControl(
  kind: StripKind,
  control: StripControl
): boolean {
  return STRIP_CONTROLS[kind].includes(control);
}

const METER_HINT = "Level after the fader";
const SOLO_HINT = "Solo: only soloed sources play";
const SOLOED_OUT_HINT = "Silenced: another source is soloed";

function formatTrim(db: number): string {
  const rounded = Math.round(db * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded} dB`;
}

export function StripMeter({
  target,
  soundId,
  className,
  title = METER_HINT,
  soloedOut = false,
}: {
  target: string;
  soundId: string | null;
  className?: string;
  title?: string;
  soloedOut?: boolean;
}) {
  const { ref, visible } = useNodeVisibility<HTMLDivElement>();
  const read = levelReader(visible ? soundId : null);
  return (
    <div
      className={cn("min-w-0", soloedOut && "opacity-40", className)}
      data-slot="strip-meter"
      data-soloed-out={soloedOut || undefined}
      ref={ref}
      title={soloedOut ? SOLOED_OUT_HINT : title}
    >
      <LevelMeter
        label={`${target} level`}
        orientation="horizontal"
        read={read}
      />
    </div>
  );
}

// oxlint-disable-next-line shadcn/no-restyle -- kit: a small Button or Toggle keeps 10 px at its ends; four of them share a narrow row. Tighter ends would replace this.
const TIGHT = "px-2";

/* oxlint-disable shadcn/no-restyle -- kit: a Toggle that is pressed has one look; on a channel strip Mute is red and Solo amber, and Solo has an amber ring while another one silences it. Colours for a pressed Toggle would replace this. */
const MUTED = "data-pressed:bg-destructive/15";
const SOLO = "data-pressed:bg-warning/20";
const SOLOED_OUT = "ring-warning/40 ring-1 ring-inset";
/* oxlint-enable shadcn/no-restyle */

export function StripMuteSolo({
  target,
  muted,
  solo,
  soloedOut = false,
  showMute = true,
  onToggleMute,
  onToggleSolo,
}: {
  target: string;
  muted: boolean;
  solo: boolean;
  soloedOut?: boolean;
  showMute?: boolean;
  onToggleMute: () => void;
  onToggleSolo: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {showMute ? (
        <Toggle
          aria-label={`Mute channel ${target}`}
          className={cn("w-6", MUTED)}
          onPressedChange={onToggleMute}
          pressed={muted}
          size="xs"
          title="Mute"
          tone="muted"
        >
          <span className="text-2xs">M</span>
        </Toggle>
      ) : null}
      <Toggle
        aria-label={`Solo ${target}`}
        className={cn("w-6", SOLO, soloedOut && SOLOED_OUT)}
        data-soloed-out={soloedOut || undefined}
        onPressedChange={onToggleSolo}
        pressed={solo}
        size="xs"
        title={soloedOut ? SOLOED_OUT_HINT : SOLO_HINT}
        tone="muted"
      >
        <span className="text-2xs">S</span>
      </Toggle>
    </div>
  );
}

type KnobProps = {
  value: number;
  onChange: (value: number) => void;
  label: string;
  ariaLabel: string;
  targetId?: string;
};

export function StripPanKnob(props: KnobProps) {
  return (
    <ChannelSlider
      defaultValue={0}
      fillFromDefault
      formatValue={formatPan}
      max={1}
      min={-1}
      step={0.01}
      {...props}
    />
  );
}

export function StripSpeedKnob(props: KnobProps) {
  return (
    <ChannelSlider
      defaultValue={1}
      fillFromDefault
      formatValue={formatSpeed}
      max={STRIP_SPEED.max}
      min={STRIP_SPEED.min}
      scale="log"
      step={0.01}
      {...props}
    />
  );
}

export type CompactSourceStripProps = {
  target: string;
  soundId: string | null;
  muted: boolean;
  solo: boolean;
  soloedOut?: boolean;
  pan: number;
  showMute?: boolean;
  onToggleMute: () => void;
  onToggleSolo: () => void;
  onPanChange: (pan: number) => void;
  className?: string;
};

export function CompactSourceStrip({
  target,
  soundId,
  muted,
  solo,
  soloedOut = false,
  pan,
  showMute = true,
  onToggleMute,
  onToggleSolo,
  onPanChange,
  className,
}: CompactSourceStripProps) {
  const throttledPan = useThrottledParam(onPanChange);
  return (
    <div
      className={cn("flex min-w-0 items-center gap-1.5", className)}
      data-slot="compact-source-strip"
    >
      <StripMeter
        className="flex-1"
        soloedOut={soloedOut}
        soundId={soundId}
        target={target}
      />
      <StripMuteSolo
        muted={muted}
        onToggleMute={onToggleMute}
        onToggleSolo={onToggleSolo}
        showMute={showMute}
        solo={solo}
        soloedOut={soloedOut}
        target={target}
      />
      <div className="nopan">
        <AudioKnob
          ariaLabel={`Pan ${target}`}
          bipolar
          className="w-auto flex-row [&>span:last-child]:ml-0.5 [&>span:last-child]:w-7 [&>span:last-child]:text-left"
          defaultValue={0}
          format={formatPan}
          max={1}
          min={-1}
          onChange={throttledPan}
          size={20}
          step={0.01}
          title={`Pan: ${formatPan(pan)}`}
          value={pan}
        />
      </div>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-2 text-xs">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="truncate tabular-nums">{value}</dd>
    </div>
  );
}

export type StationDetails = {
  isPlaying: boolean;
  isBuffering: boolean;
  format: "hls" | "progressive";
  bitrate: number | null;
  codec: string | null;
};

function bufferingState({ isBuffering, isPlaying }: StationDetails): string {
  if (!isPlaying) {
    return "Stopped";
  }
  return isBuffering ? "Buffering…" : "Steady";
}

function StationDetailList({ details }: { details: StationDetails }) {
  return (
    <dl className="flex flex-col gap-1" data-slot="station-details">
      <Detail label="Stream" value={bufferingState(details)} />
      <Detail
        label="Format"
        value={details.format === "hls" ? "HLS" : "Progressive"}
      />
      {details.bitrate ? (
        <Detail label="Bitrate" value={`${details.bitrate} kbps`} />
      ) : null}
      {details.codec ? <Detail label="Codec" value={details.codec} /> : null}
    </dl>
  );
}

export type MediaTransportProps = {
  soundId: string | null;
  strip: MediaStrip;
  canCueListen: boolean;
  onSeek: (position: number) => void;
  onSetCue: () => void;
  onJumpToCue: () => void;
};

function MediaTransport({
  target,
  soundId,
  strip,
  canCueListen,
  onSeek,
  onSetCue,
  onJumpToCue,
  onStripChange,
}: MediaTransportProps & {
  target: string;
  onStripChange: (patch: Partial<MediaStrip>) => void;
}) {
  const progress = useTrackProgress(soundId);
  const seekable = Number.isFinite(progress.duration) && progress.duration > 0;
  return (
    <div className="flex flex-col gap-2" data-slot="media-transport">
      {seekable ? (
        <SeekableProgress
          duration={progress.duration}
          onSeek={onSeek}
          position={progress.position}
        />
      ) : (
        <p className="text-muted-foreground text-xs">
          Play it to seek and set a cue
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <Toggle
          aria-label={`Loop ${target}`}
          className={TIGHT}
          onPressedChange={(loop) => onStripChange({ loop })}
          pressed={strip.loop}
          size="sm"
          title="Loop: repeat the whole track at its end"
          variant="outline"
        >
          <Repeat1Icon className="size-3.5" />
          Loop
        </Toggle>
        <Button
          className={TIGHT}
          disabled={!seekable}
          onClick={onSetCue}
          size="sm"
          title="Set the cue point here"
          variant="outline"
        >
          <MapPinIcon className="size-3.5" />
          Set cue
        </Button>
        <Button
          aria-label={
            strip.cue === null ? "Cue" : `Cue: jump to ${formatTime(strip.cue)}`
          }
          className={TIGHT}
          disabled={strip.cue === null || !seekable}
          onClick={onJumpToCue}
          size="sm"
          title={strip.cue === null ? "Set a cue first" : "Jump to the cue"}
          variant="outline"
        >
          <SkipBackIcon className="size-3.5" />
          Cue
          {strip.cue === null ? null : (
            <span className="text-muted-foreground tabular-nums">
              {formatTime(strip.cue)}
            </span>
          )}
        </Button>
        {canCueListen ? (
          <Toggle
            aria-label={`Cue listen ${target}`}
            className={TIGHT}
            onPressedChange={(cueListen) => onStripChange({ cueListen })}
            pressed={strip.cueListen}
            size="sm"
            title="Hear it pre-fader on the cue output"
            variant="outline"
          >
            <HeadphonesIcon className="size-3.5" />
            Cue listen
          </Toggle>
        ) : null}
      </div>
    </div>
  );
}

export type InputControls = {
  strip: InputStrip;
  isPlaying: boolean;
  isLoading: boolean;
  canGoLive: boolean;
  onToggleLive: () => void;
  channelSelection: ChannelSelection;
  onChannelsChange: (selection: ChannelSelection) => void;
  echoCancellation: boolean;
  onEchoCancellationChange: (enabled: boolean) => void;
};

function InputStripControls({
  target,
  input,
}: {
  target: string;
  input: InputControls;
}) {
  const echoId = useId();
  return (
    <div className="flex flex-col gap-2" data-slot="input-controls">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span
          className="text-muted-foreground"
          title="Hear the input live through its cables"
        >
          Monitor
        </span>
        <InputLiveButton
          disabled={!(input.canGoLive || input.isPlaying)}
          isLoading={input.isLoading}
          isPlaying={input.isPlaying}
          onToggle={input.onToggleLive}
          target={target}
        />
      </div>
      <InputChannelSelect
        onChange={input.onChannelsChange}
        value={input.channelSelection}
      />
      <div className="flex items-center justify-between gap-2 text-xs">
        <label
          className="text-muted-foreground"
          htmlFor={echoId}
          title="The browser's own feedback guard. It also colours music."
        >
          Echo cancellation
        </label>
        <Switch
          checked={input.echoCancellation}
          id={echoId}
          onCheckedChange={(checked) => input.onEchoCancellationChange(checked)}
        />
      </div>
    </div>
  );
}

export type SourceStripProps = {
  kind: StripKind;
  target: string;
  soundId: string | null;
  strip: SourceStripData;
  muted: boolean;
  soloedOut?: boolean;
  showMute?: boolean;
  onToggleMute: () => void;
  onStripChange: (patch: Partial<MediaStrip & InputStrip>) => void;
  media?: MediaTransportProps;
  station?: StationDetails;
  input?: InputControls;
};

export function SourceStrip({
  kind,
  target,
  soundId,
  strip,
  muted,
  soloedOut = false,
  showMute = true,
  onToggleMute,
  onStripChange,
  media,
  station,
  input,
}: SourceStripProps) {
  const has = (control: StripControl) => hasStripControl(kind, control);
  const pendingChange = useRef<Partial<MediaStrip & InputStrip>>({});
  const throttledChange = useThrottledParam(
    (patch: Partial<MediaStrip & InputStrip>) => {
      pendingChange.current = {};
      onStripChange(patch);
    }
  );
  const changeStrip = (patch: Partial<MediaStrip & InputStrip>) => {
    pendingChange.current = { ...pendingChange.current, ...patch };
    throttledChange(pendingChange.current);
  };
  const speed = "speed" in strip ? strip : null;
  return (
    <div className="flex flex-col gap-3" data-slot="source-strip">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground w-10 shrink-0 text-xs">
          {kind === "deviceIn" ? "Input" : "Level"}
        </span>
        <StripMeter
          className="flex-1"
          soloedOut={soloedOut}
          soundId={soundId}
          target={target}
          title={
            kind === "deviceIn" ? "Input level, after its fader" : METER_HINT
          }
        />
        <StripMuteSolo
          muted={muted}
          onToggleMute={onToggleMute}
          onToggleSolo={() => onStripChange({ solo: !strip.solo })}
          showMute={showMute}
          solo={strip.solo}
          soloedOut={soloedOut}
          target={target}
        />
      </div>
      <div className="flex flex-wrap items-start gap-x-2 gap-y-3">
        <ChannelSlider
          ariaLabel={`Trim ${target}`}
          defaultValue={0}
          fillFromDefault
          formatValue={formatTrim}
          label="Trim"
          max={STRIP_TRIM_DB.max}
          min={STRIP_TRIM_DB.min}
          onChange={(trimDb) => changeStrip({ trimDb })}
          step={0.5}
          value={strip.trimDb}
        />
        <StripPanKnob
          ariaLabel={`Pan ${target}`}
          label="Pan"
          onChange={(pan) => changeStrip({ pan })}
          value={strip.pan}
        />
        {speed && has("speed") ? (
          <div className="flex flex-col items-center gap-1">
            <StripSpeedKnob
              ariaLabel={`Speed ${target}`}
              label="Speed"
              onChange={(value) => changeStrip({ speed: value })}
              value={speed.speed}
            />
            <Toggle
              aria-label={`Key lock ${target}`}
              // oxlint-disable-next-line shadcn/no-restyle -- kit: the smallest Toggle has words of 12 px; this one stands below a knob, whose own are 10 px. A smaller size would replace this.
              className="text-2xs px-1.5"
              onPressedChange={(keyLock) => onStripChange({ keyLock })}
              pressed={speed.keyLock}
              size="xs"
              title="Key lock: keep the pitch while the speed changes"
              variant="outline"
            >
              Key lock
            </Toggle>
          </div>
        ) : null}
      </div>
      {speed && media && has("seek") ? (
        <MediaTransport
          {...media}
          onStripChange={onStripChange}
          strip={speed}
          target={target}
        />
      ) : null}
      {station && has("format") ? (
        <StationDetailList details={station} />
      ) : null}
      {input && has("monitor") ? (
        <InputStripControls input={input} target={target} />
      ) : null}
    </div>
  );
}
