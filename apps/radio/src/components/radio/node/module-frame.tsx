import type { KnobMapping } from "@avoid.quest/media/opendaw";
import {
  AudioKnob,
  AudioSlider as Slider,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@avoid.quest/ui";
import {
  MoreHorizontalIcon,
  ReplaceIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type {
  ComponentType,
  CSSProperties,
  KeyboardEvent,
  ReactNode,
  RefObject,
  SyntheticEvent,
} from "react";

import { MidiControlWrapper } from "@/components/audio/midi-control-wrapper";
import { useThrottledParam } from "@/lib/hooks/use-throttled-param";
import { portsWithOutputs } from "@/lib/node-graph/branches";
import {
  getNodeDefinition,
  isShipped,
  portHandleId,
} from "@/lib/node-graph/catalogue";
import type { NodePort as PortDefinition } from "@/lib/node-graph/catalogue";
import { portName } from "@/lib/node-graph/describe";
import type { NodeType } from "@/lib/node-graph/schema";
import type { Verdict } from "@/lib/node-graph/validate";

import type { Position, useUpdateNodeInternals } from "./flow-adapter";

export const INTERACTIVE = "nodrag nowheel";

export function keepControlKeys(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.length === 1) {
    return;
  }
  event.stopPropagation();
}

export const CONTROL_COLUMN_PX = 64;
export const MAX_CONTROL_COLUMNS = 4;
const COLUMN_GAP_PX = 8;
const BODY_PADDING_PX = 16;
export const RELEASE_DELAY_MS = 48;
export const WHEEL_SETTLE_MS = 300;

function gestureControl(event: SyntheticEvent): EventTarget | null {
  const { target } = event;
  return target instanceof Element
    ? (target.closest('[role="slider"]') ?? target)
    : target;
}

type PendingStep = {
  control: EventTarget | null;
  release: () => void;
  timer: ReturnType<typeof setTimeout>;
  wheel: boolean;
};

function takeStep(pending: RefObject<PendingStep | null>): void {
  const step = pending.current;
  if (!step) {
    return;
  }
  clearTimeout(step.timer);
  pending.current = null;
  step.release();
}

export function useReleaseStep(onRelease: () => void) {
  const pending = useRef<PendingStep | null>(null);
  const flush = () => takeStep(pending);
  const schedule = (event: SyntheticEvent, wheel: boolean) => {
    const control = gestureControl(event);
    const step = pending.current;
    if (step?.wheel && wheel && step.control === control) {
      clearTimeout(step.timer);
    } else {
      flush();
    }
    pending.current = {
      control,
      release: onRelease,
      timer: setTimeout(flush, wheel ? WHEEL_SETTLE_MS : RELEASE_DELAY_MS),
      wheel,
    };
  };
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the undo steps: one still pending when the controls go is taken, not dropped
  useEffect(() => () => takeStep(pending), []);
  return {
    onKeyDownCapture: flush,
    onKeyUp: (event: SyntheticEvent) => schedule(event, false),
    onPointerDownCapture: flush,
    onPointerUp: (event: SyntheticEvent) => schedule(event, false),
    onWheelCapture: (event: SyntheticEvent) => schedule(event, true),
  };
}

export function moduleWidth(columns: number, minColumns: number): number {
  const count = Math.min(MAX_CONTROL_COLUMNS, Math.max(minColumns, columns, 1));
  return (
    BODY_PADDING_PX + count * CONTROL_COLUMN_PX + (count - 1) * COLUMN_GAP_PX
  );
}

export function ModuleFrame({
  width,
  minHeight,
  on,
  selected = false,
  children,
}: {
  width: number;
  minHeight?: number;
  on: boolean;
  selected?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "bg-card text-card-foreground rounded-md border",
        on ? "border-primary/20" : "border-border",
        selected && "border-ring"
      )}
      style={{ minHeight, width }}
    >
      <div className={cn("rounded-md", on && "bg-primary/5")}>{children}</div>
    </div>
  );
}

export function ModuleHeader({
  icon: Icon,
  title,
  on,
  badge,
  enabled,
  onEnabledChange,
  onInspect,
  onReset,
  onSwap,
  onRemove,
}: {
  icon: LucideIcon;
  title: string;
  on: boolean;
  badge?: ReactNode;
  enabled?: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  onInspect?: () => void;
  onReset?: () => void;
  onSwap?: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex h-8 items-center gap-1.5 pr-1 pl-2">
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-sm",
          on ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
        )}
      >
        <Icon aria-hidden="true" className="size-3.5" />
      </span>
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-xs font-medium",
          enabled === false && "text-muted-foreground"
        )}
        title={title}
      >
        {title}
      </span>
      {badge}
      <div
        className={cn("flex shrink-0 items-center gap-1", INTERACTIVE)}
        onKeyDown={keepControlKeys}
        role="presentation"
      >
        {onEnabledChange && enabled !== undefined ? (
          <Switch
            aria-label={`${title} on`}
            checked={enabled}
            onCheckedChange={(checked) => onEnabledChange?.(checked)}
          />
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={`Options for ${title}`}
                size="icon-xs"
                tone="muted"
                variant="ghost"
              />
            }
          >
            <MoreHorizontalIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onInspect ? (
              <DropdownMenuItem onClick={onInspect}>
                <SlidersHorizontalIcon />
                All settings
              </DropdownMenuItem>
            ) : null}
            {onSwap ? (
              <DropdownMenuItem onClick={onSwap}>
                <ReplaceIcon />
                Swap effect…
              </DropdownMenuItem>
            ) : null}
            {onReset ? (
              <DropdownMenuItem onClick={onReset}>
                <RotateCcwIcon />
                Reset to defaults
              </DropdownMenuItem>
            ) : null}
            {onInspect || onSwap || onReset ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem onClick={onRemove} variant="destructive">
              <Trash2Icon />
              Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

export function ModuleControls({
  onRelease,
  children,
}: {
  onRelease: () => void;
  children: ReactNode;
}) {
  const release = useReleaseStep(onRelease);
  return (
    <div
      className={cn(
        "border-border-subtle bg-muted/30 flex items-start gap-x-2 rounded-b-md border-t px-2 py-2",
        INTERACTIVE
      )}
      onKeyDown={keepControlKeys}
      role="presentation"
      {...release}
    >
      {children}
    </div>
  );
}

function ControlColumn({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex w-16 shrink-0 flex-col items-center gap-1">
      <span
        className="text-muted-foreground text-2xs w-full truncate text-center leading-none"
        title={label}
      >
        {label}
      </span>
      {children}
    </div>
  );
}

export type ModuleKnobProps = {
  throttle?: boolean;
  label: string;
  name: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  wheelStep?: number;
  defaultValue?: number;
  bipolar?: boolean;
  scale?: "linear" | "log";
  mapping?: KnobMapping;
  format: (value: number) => string;
  description?: string;
  midiTargetId?: string;
  isDimmed?: boolean;
  onChange: (value: number) => void;
};

export function ModuleKnob({
  label,
  name,
  value,
  min,
  max,
  step = 0.01,
  wheelStep,
  defaultValue,
  bipolar,
  scale,
  mapping,
  format,
  description,
  midiTargetId,
  isDimmed = false,
  onChange,
  throttle = true,
}: ModuleKnobProps) {
  const throttledOnChange = useThrottledParam(onChange);
  const [stray, setStray] = useState({
    high: Number.NEGATIVE_INFINITY,
    low: Number.POSITIVE_INFINITY,
  });
  const low = value < min ? Math.min(stray.low, value) : stray.low;
  const high = value > max ? Math.max(stray.high, value) : stray.high;
  if (low !== stray.low || high !== stray.high) {
    setStray({ high, low });
  }
  const knob = (ghostValue?: number) => (
    <div className={cn("nopan", isDimmed && "opacity-50")}>
      <AudioKnob
        ariaLabel={name}
        bipolar={bipolar ?? (defaultValue !== undefined && min < 0 && max > 0)}
        defaultValue={defaultValue}
        format={format}
        ghostValue={ghostValue}
        mapping={low < min || high > max ? undefined : mapping}
        max={Math.max(max, high)}
        min={Math.min(min, low)}
        onChange={throttle ? throttledOnChange : onChange}
        scale={scale}
        size={36}
        step={step}
        title={description ? `${label}: ${description}` : label}
        value={value}
        wheelStep={wheelStep}
      />
    </div>
  );
  return (
    <ControlColumn label={label}>
      {midiTargetId ? (
        <MidiControlWrapper targetId={midiTargetId}>{knob}</MidiControlWrapper>
      ) : (
        knob()
      )}
    </ControlColumn>
  );
}

export function ModuleFader({
  defaultValue,
  ends: [start, end],
  format,
  name,
  value,
  midiTargetId,
  onChange,
}: {
  defaultValue: number;
  ends: readonly [string, string];
  format: (value: number) => string;
  name: string;
  value: number;
  midiTargetId: string;
  onChange: (value: number) => void;
}) {
  const throttledOnChange = useThrottledParam(onChange);
  return (
    <div className="w-full py-1.5">
      <MidiControlWrapper targetId={midiTargetId}>
        {(ghostValue) => (
          <div className="flex items-center gap-1.5 text-xs font-medium">
            <span aria-hidden="true">{start}</span>
            <div className="nopan contents">
              <Slider
                aria-label={name}
                aria-valuetext={format(value)}
                className="flex-1 touch-none"
                defaultMarkerValue={defaultValue}
                defaultValue={[defaultValue]}
                ghostValue={ghostValue}
                max={1}
                min={0}
                onValueChange={([next = defaultValue]) =>
                  throttledOnChange(next)
                }
                size="lg"
                snapToDefault
                step={0.01}
                value={[value]}
                variant="fader"
              />
            </div>
            <span aria-hidden="true">{end}</span>
          </div>
        )}
      </MidiControlWrapper>
    </div>
  );
}

export function ModuleSelect({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  name: string;
  value: string;
  options: readonly { value: string; label: string; short?: string }[];
  onChange: (value: string) => void;
}) {
  const selected = options.find((option) => option.value === value);
  return (
    <ControlColumn label={label}>
      <Select
        onValueChange={(next) => {
          if (next !== null) {
            onChange(next);
          }
        }}
        value={value}
      >
        <SelectTrigger
          aria-label={name}
          // oxlint-disable-next-line shadcn/no-restyle -- kit: the smallest SelectTrigger has words of 12 px; a column of a node is 64 px wide. A smaller size would replace this.
          className="data-[size=xs]:text-2xs w-full data-[size=xs]:px-1.5 data-[size=xs]:[&_svg:not([class*='size-'])]:size-3"
          size="xs"
          title={selected?.label}
        >
          <SelectValue>{selected?.short ?? selected?.label}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </ControlColumn>
  );
}

export function ModuleSwitch({
  label,
  name,
  checked,
  description,
  onChange,
}: {
  label: string;
  name: string;
  checked: boolean;
  description?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <ControlColumn label={label}>
      <div className="flex h-9 items-center" title={description}>
        <Switch
          aria-label={name}
          checked={checked}
          onCheckedChange={(next) => onChange(next)}
        />
      </div>
    </ControlColumn>
  );
}

export function controlName(title: string, label: string): string {
  if (label.toLowerCase() === title.toLowerCase()) {
    return title;
  }
  return `${title} ${label.length > 1 ? label.toLowerCase() : label}`;
}

export type NodePortProps = {
  type: NodeType;
  port: PortDefinition;
  label: string;
  ariaLabel: string;
  position: Position;
  style?: CSSProperties;
  className?: string;
};

export function nodePortState({
  type,
  port,
  label,
  cables,
  hint,
}: Pick<NodePortProps, "type" | "port" | "label"> & {
  cables: number;
  hint: Verdict | undefined;
}) {
  const definition = getNodeDefinition(type);
  const shipped = isShipped(port.ship ?? definition.ship, "v1");
  const room = cables < port.max;
  return {
    className: cn(
      hint?.ok && "node-port-accept",
      hint?.ok === false && "node-port-locked"
    ),
    isConnectableEnd: hint ? hint.ok : shipped && room,
    isConnectableStart: shipped && (port.direction === "out" || room),
    title: hint?.ok === false ? hint.message : label,
  };
}

export type FlowPorts = {
  Position: typeof Position;
  updateNodeInternals: ReturnType<typeof useUpdateNodeInternals>;
  Port: ComponentType<NodePortProps>;
};

const FlowPortsContext = createContext<FlowPorts | null>(null);

export const FlowPortsProvider = FlowPortsContext.Provider;

export function NodePort(props: NodePortProps) {
  const flow = useContext(FlowPortsContext);
  if (!flow) {
    return null;
  }
  const { Port } = flow;
  return <Port {...props} />;
}

export function ModulePorts({
  type,
  title,
  nodeId,
  outputIds,
  outputLabel = portName,
}: {
  type: NodeType;
  title: string;
  nodeId?: string;
  outputIds?: readonly string[];
  outputLabel?: (port: PortDefinition) => string;
}) {
  const flow = useContext(FlowPortsContext);
  const shown = outputIds?.join(" ");
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- React Flow, which has to measure the ports again when some come or go
  useEffect(() => {
    if (flow && nodeId && shown !== undefined) {
      flow.updateNodeInternals(nodeId);
    }
  }, [flow, nodeId, shown]);
  if (!flow) {
    return null;
  }
  const { Position: Side } = flow;
  const definition = getNodeDefinition(type);
  const ports = (
    outputIds ? portsWithOutputs(type, outputIds) : definition.ports
  ).filter((port) => isShipped(port.ship ?? definition.ship, "v1"));
  const inputs = ports.filter((port) => port.direction === "in");
  const outputs = ports.filter((port) => port.direction === "out");
  const handles = (side: typeof inputs, position: Position) =>
    side.map((port, index) => {
      const name =
        port.direction === "out" ? outputLabel(port) : portName(port);
      return (
        <NodePort
          ariaLabel={`${title} ${name.toLowerCase()}`}
          key={portHandleId(port)}
          label={name}
          port={port}
          position={position}
          style={
            side.length > 1
              ? { top: `${((index + 1) / (side.length + 1)) * 100}%` }
              : undefined
          }
          type={type}
        />
      );
    });
  return (
    <>
      {handles(inputs, Side.Left)}
      {handles(outputs, Side.Right)}
    </>
  );
}
