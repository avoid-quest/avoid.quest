import {
  Badge,
  Button,
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  Switch,
} from "@avoid.quest/ui";
import {
  HeadphonesIcon,
  MicIcon,
  PauseIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useEffect, useId } from "react";
import type { ReactNode } from "react";

import {
  buildChannelOptions,
  deserializeSelection,
  serializeSelection,
} from "@/components/radio/dj/deck/deck-panel-sections";
import type { ChannelSelection } from "@/lib/audio";

import type { NodeDevice } from "./use-node-devices";

const INPUT_CHANNELS = 2;

export function DeviceNote({
  tone = "hint",
  className,
  children,
}: {
  tone?: "hint" | "warning";
  className?: string;
  children: ReactNode;
}) {
  return (
    <p
      className={cn(
        "rounded-md px-2.5 py-1.5 text-xs",
        tone === "warning"
          ? "bg-warning/10 text-warning"
          : "bg-muted/50 text-muted-foreground",
        className
      )}
      role={tone === "warning" ? "status" : undefined}
    >
      {children}
    </p>
  );
}

export function InputLiveBadge({
  isLive,
  isLoading = false,
}: {
  isLive: boolean;
  isLoading?: boolean;
}) {
  const settled = isLive ? "Live" : "Paused";
  const label = isLoading ? "Starting" : settled;
  return (
    <Badge className="h-5" size="sm" variant={isLive ? "default" : "secondary"}>
      {label}
    </Badge>
  );
}

export function InputLiveButton({
  target,
  isPlaying,
  isLoading,
  disabled = false,
  compact = false,
  onToggle,
}: {
  target: string;
  isPlaying: boolean;
  isLoading: boolean;
  disabled?: boolean;
  compact?: boolean;
  onToggle: () => void;
}) {
  const label = isPlaying ? "Pause input" : "Go live";
  const Icon = isPlaying ? PauseIcon : MicIcon;
  const name = isPlaying ? `Pause input ${target}` : `Go live ${target}`;
  return (
    <Button
      aria-label={name}
      className="shrink-0"
      disabled={disabled || isLoading}
      onClick={onToggle}
      size={compact ? "icon-sm" : "sm"}
      title={isPlaying ? "Pause input audio" : "Play input audio"}
      variant={isPlaying ? "outline" : "default"}
    >
      {isLoading ? <Spinner /> : <Icon />}
      {compact ? null : <span>{label}</span>}
    </Button>
  );
}

export function DeviceSelect({
  label,
  placeholder,
  devices,
  value,
  isLoading,
  onChange,
  onRefresh,
}: {
  label: string;
  placeholder: string;
  devices: readonly NodeDevice[];
  value: string | null;
  isLoading: boolean;
  onChange: (device: NodeDevice) => void;
  onRefresh: () => void;
}) {
  const known = devices.some((device) => device.deviceId === value);
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Select
        disabled={isLoading || devices.length === 0}
        onValueChange={(deviceId) => {
          const device = devices.find((entry) => entry.deviceId === deviceId);
          if (device) {
            onChange(device);
          }
        }}
        value={known && value ? value : null}
      >
        <SelectTrigger aria-label={label} className="min-w-0 flex-1" size="xs">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {devices.map((device) => (
            <SelectItem key={device.deviceId} value={device.deviceId}>
              {device.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        aria-label="Refresh devices"
        className="shrink-0"
        disabled={isLoading}
        onClick={onRefresh}
        size="icon-sm"
        title="Refresh devices"
        tone="muted"
        variant="ghost"
      >
        <RefreshCwIcon className={isLoading ? "animate-spin" : undefined} />
      </Button>
    </div>
  );
}

export function InputChannelSelect({
  value,
  onChange,
}: {
  value: ChannelSelection;
  onChange: (selection: ChannelSelection) => void;
}) {
  const id = useId();
  const options = buildChannelOptions(INPUT_CHANNELS);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <label
        className="text-muted-foreground w-14 shrink-0 text-xs"
        htmlFor={id}
        title="Browsers give at most 2 channels a device. For others, make an aggregate device in your system's audio settings."
      >
        Channel
      </label>
      <Select
        onValueChange={(key) => {
          if (key !== null) {
            onChange(deserializeSelection(key));
          }
        }}
        value={serializeSelection(value)}
      >
        <SelectTrigger
          aria-label="Input channels"
          className="min-w-0 flex-1"
          id={id}
          size="xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.key} value={option.key}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function FeedbackGuard({
  echoCancellation,
  onEchoCancellationChange,
}: {
  echoCancellation: boolean;
  onEchoCancellationChange?: (enabled: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="bg-warning/10 text-warning flex flex-col gap-1.5 rounded-md px-2.5 py-1.5 text-xs">
      <output className="flex items-center gap-1.5">
        <HeadphonesIcon aria-hidden="true" className="size-3.5 shrink-0" />
        Use headphones: a mic into speakers can howl
      </output>
      {onEchoCancellationChange ? (
        <div className="flex items-center justify-between gap-2">
          <label
            className="text-foreground"
            htmlFor={id}
            title="The browser's own feedback guard. It also colours music."
          >
            Echo cancellation
          </label>
          <Switch
            checked={echoCancellation}
            id={id}
            onCheckedChange={(checked) => onEchoCancellationChange(checked)}
          />
        </div>
      ) : null}
    </div>
  );
}

export function useUnpluggedPause(
  unplugged: boolean,
  isPlaying: boolean,
  pause: () => void
) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the player, which goes on by itself when a device is unplugged
  useEffect(() => {
    if (unplugged && isPlaying) {
      pause();
    }
  }, [unplugged, isPlaying, pause]);
}
