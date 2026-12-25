/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { AudioSlider, cn, Switch } from "@avoid.quest/ui";
import { useStore } from "@tanstack/react-store";
import { FileAudioIcon, SearchIcon } from "lucide-react";
import { useEffect } from "react";
import type { CSSProperties, ReactNode } from "react";

import type { EffectConfig, Radio } from "@/lib/audio";
import { useHasEnteredViewport } from "@/lib/hooks/use-has-entered-viewport";
import { useNodeMaster } from "@/lib/hooks/use-node-session";
import { useRadioMetadata } from "@/lib/hooks/use-radio-metadata";
import { branchName, isSplitNode } from "@/lib/node-graph/branches";
import {
  findPort,
  isEffectNodeType,
  portHandleId,
} from "@/lib/node-graph/catalogue";
import { nodeLabel, portName } from "@/lib/node-graph/describe";
import { setEffectParams } from "@/lib/node-graph/graph-edits";
import { setModulatorParams } from "@/lib/node-graph/modulation-parameters";
import { commitNodeGraph, nodeStore } from "@/lib/node-graph/node-store";
import { portKey } from "@/lib/node-graph/palette";
import { isModulationNode, isRadioSourceNode } from "@/lib/node-graph/schema";
import type { GraphNode, RadioSourceNodeType } from "@/lib/node-graph/schema";
import { isLocalFileGone } from "@/lib/node-graph/sources";
import { parseHandleId } from "@/lib/node-graph/validate";

import { Artwork } from "../radio-now-playing";
import { SourcePlayButton } from "../source-play-button";
import { connectionHints } from "./connection-hints";
import { Position, useUpdateNodeInternals } from "./flow-adapter";
import type { FlowNodeProps } from "./flow-adapter";
import { INTERACTIVE, NodePort } from "./module-frame";
import { useNodeActions } from "./node-actions";
import { nodeIcon } from "./node-icons";
import { NodeResume } from "./node-master";
import { PHONE_NODE_WIDTH, phoneNodeHeight, phonePorts } from "./phone-layout";
import { useSourceLane } from "./source-node-frame";
import { sourceChipOf } from "./track-content";

/**
 * Phone Node
 *
 * Every node as a phone draws it: what one wants all the time, big enough for
 * a thumb. Its cover plays, its level turns, its port wires, and the rest of
 * it opens the drawer with everything else.
 */

/**
 * A level one takes by its grip. Its track lets the finger through to the
 * canvas, so that moving around turns nothing up.
 */
function Level({
  target,
  volume,
  onChange,
  onCommit,
}: {
  target: string;
  volume: number;
  onChange: (volume: number) => void;
  onCommit?: () => void;
}) {
  return (
    <AudioSlider
      aria-label={`Volume ${target}`}
      aria-valuetext={`${Math.round(volume * 100)}%`}
      className={cn(
        // It ends a finger's width before the port.
        "phone-level mr-4 -ml-2 h-5 min-h-0! w-auto!",
        INTERACTIVE
      )}
      max={1}
      min={0}
      onValueChange={([value]) => onChange(value ?? 0)}
      onValueCommit={onCommit}
      step={0.01}
      value={[volume]}
    />
  );
}

function Tile({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "relative flex w-13 shrink-0 items-center justify-center self-stretch overflow-hidden rounded-l-[inherit] [&>svg]:size-5",
        className
      )}
    >
      {children}
    </span>
  );
}

function Name({ name, children }: { name: string; children?: ReactNode }) {
  return (
    <div className="min-w-0 flex-1 pr-5 pl-3">
      <p className="truncate text-sm leading-5 font-medium" dir="auto">
        {name}
      </p>
      {children}
    </div>
  );
}

type SourceNode = Extract<
  GraphNode,
  { type: RadioSourceNodeType | "deviceIn" }
>;

/** A source's cover under Play, its name, and its level or why it doesn't play. */
function SourceBody({
  node,
  cover,
  isHidden = false,
}: {
  node: SourceNode;
  cover: ReactNode;
  isHidden?: boolean;
}) {
  const lane = useSourceLane(node.id);
  const name = nodeLabel(node);
  return (
    <>
      <Tile className={cn(isHidden && "opacity-50")}>
        {cover}
        {isHidden ? null : (
          <SourcePlayButton
            // Dark behind the sign, the cover clear around it.
            className="absolute inset-0 size-full rounded-none border-0 bg-transparent bg-radial from-black/65 from-25% to-black/10 to-75% text-white hover:bg-transparent hover:text-white dark:bg-transparent dark:hover:bg-transparent"
            iconClassName="size-6 fill-current"
            isLoading={lane.isLoading}
            isPlaying={lane.isPlaying}
            label={name}
            onClick={lane.onTogglePlayPause}
          />
        )}
      </Tile>
      <Name name={name}>
        {lane.error ? (
          <p className="text-destructive truncate text-xs leading-5">
            {lane.error}
          </p>
        ) : (
          <Level
            onChange={lane.onVolumeChange}
            onCommit={lane.onVolumeCommit}
            target={name}
            volume={node.data.muted ? 0 : node.data.volume}
          />
        )}
      </Name>
    </>
  );
}

function StationBody({ node, radio }: { node: SourceNode; radio: Radio }) {
  const { isLoading, isPlaying } = useSourceLane(node.id);
  const { elementRef, hasEnteredViewport } =
    useHasEnteredViewport<HTMLSpanElement>();
  const isHidden = radio.enabled === false;
  const { metadata } = useRadioMetadata({
    enabled: !isHidden && (isPlaying || hasEnteredViewport),
    poll: isPlaying && !isLoading,
    radio,
  });
  return (
    <SourceBody
      cover={
        <span className="size-full" ref={elementRef}>
          <Artwork
            className="size-full rounded-none border-0"
            metadata={isHidden ? null : metadata}
            radio={radio}
          />
        </span>
      }
      isHidden={isHidden}
      node={node}
    />
  );
}

function SpeakersBody() {
  const { masterMuted, masterVolume, setMasterVolume } = useNodeMaster();
  const Icon = nodeIcon("speakers");
  return (
    <>
      <Tile className="bg-muted">
        <Icon aria-hidden="true" />
      </Tile>
      <Name name="Speakers">
        <Level
          onChange={setMasterVolume}
          target="all"
          volume={masterMuted ? 0 : masterVolume}
        />
      </Name>
      <NodeResume className="mr-6" />
    </>
  );
}

/** An effect or a modulator with its switch, or a node that has nothing to switch. */
function ModuleBody({ node }: { node: GraphNode }) {
  const Icon = nodeIcon(node.type);
  const name = nodeLabel(node);
  let isOn: boolean | null = null;
  if (isEffectNodeType(node.type)) {
    isOn = (node.data as { effect: EffectConfig }).effect.enabled;
  } else if (isModulationNode(node)) {
    isOn = node.data.enabled;
  }
  return (
    <>
      <Tile
        className={
          isOn ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
        }
      >
        <Icon aria-hidden="true" />
      </Tile>
      <Name name={name} />
      {isOn === null ? null : (
        <Switch
          aria-label={`${name} on`}
          checked={isOn}
          className="mr-7"
          onCheckedChange={(enabled) =>
            commitNodeGraph(
              (graph) =>
                isModulationNode(node)
                  ? setModulatorParams(graph, node.id, { enabled })
                  : setEffectParams(graph, node.id, { enabled }),
              nodeStore,
              "snapshot"
            )
          }
        />
      )}
    </>
  );
}

function bodyOf(node: GraphNode): ReactNode {
  if (node.type === "speakers") {
    return <SpeakersBody />;
  }
  if (node.type === "deviceIn" && node.data.deviceId !== null) {
    const Icon = nodeIcon(node.type);
    return <SourceBody cover={<Icon aria-hidden="true" />} node={node} />;
  }
  if (!isRadioSourceNode(node)) {
    return <ModuleBody node={node} />;
  }
  const radio = node.data.radio as Radio | null;
  if (!radio || isLocalFileGone(radio)) {
    const isFile = node.type === "file";
    return (
      <>
        <Tile className="text-muted-foreground">
          {isFile ? (
            <FileAudioIcon aria-hidden="true" />
          ) : (
            <SearchIcon aria-hidden="true" />
          )}
        </Tile>
        <Name name={isFile ? "Choose a file" : "Search"} />
      </>
    );
  }
  if (node.type === "station") {
    return <StationBody node={node} radio={radio} />;
  }
  const { color } = sourceChipOf(radio);
  return (
    <SourceBody
      cover={<span className="size-full" style={{ backgroundColor: color }} />}
      node={node}
    />
  );
}

/** The ports a cable being made may end on, as handle ids, `null` while none is made. */
function useFittingPorts(nodeId: string): string | null {
  return useStore(connectionHints, (hints) => {
    if (!hints) {
      return null;
    }
    const start = portKey(nodeId, "");
    return [...hints.verdicts]
      .filter(([key, verdict]) => verdict.ok && key.startsWith(start))
      .map(([key]) => key.slice(start.length))
      .join(" ");
  });
}

function PhonePorts({
  node,
  handles,
  sourcePosition,
  targetPosition,
}: {
  node: GraphNode;
  handles: string[];
  sourcePosition: Position;
  targetPosition: Position;
}) {
  const { isLoading, isPlaying } = useSourceLane(node.id);
  const updateNodeInternals = useUpdateNodeInternals();
  const drawn = [sourcePosition, targetPosition, ...handles].join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: React Flow doesn't see a port move by itself
  useEffect(() => {
    updateNodeInternals(node.id);
  }, [drawn, node.id, updateNodeInternals]);
  const ports = handles.flatMap((handle) => {
    const parsed = parseHandleId(handle);
    const port =
      parsed && findPort(node.type, parsed.direction, parsed.kind, parsed.name);
    return port
      ? [
          {
            handle,
            port,
            side: port.direction === "out" ? sourcePosition : targetPosition,
          },
        ]
      : [];
  });
  return ports.map(({ handle, port, side }) => {
    const beside = ports.filter((other) => other.side === side);
    const index = beside.findIndex((other) => other.handle === handle);
    const name =
      isSplitNode(node) && port.direction === "out"
        ? branchName(node, handle)
        : portName(port);
    return (
      <NodePort
        ariaLabel={`${nodeLabel(node)} ${name.toLowerCase()}`}
        className={cn(
          "phone-port",
          port.direction === "out" &&
            isPlaying &&
            !isLoading &&
            "node-port-live"
        )}
        key={handle}
        label={name}
        port={port}
        position={side}
        style={
          {
            // Ports under each other share the height, one alone takes all of it.
            "--reach": beside.length > 1 ? "13px" : "20px",
            top: `${((index + 0.5) / beside.length) * 100}%`,
          } as CSSProperties
        }
        type={node.type}
      />
    );
  });
}

export function PhoneNode({
  id,
  selected,
  sourcePosition = Position.Right,
  targetPosition = Position.Right,
}: FlowNodeProps) {
  const actions = useNodeActions();
  const { isLoading, isPlaying } = useSourceLane(id);
  const node = useStore(nodeStore, ({ graph }) =>
    graph?.nodes.find((entry) => entry.id === id)
  );
  const used = useStore(nodeStore, ({ graph }) =>
    graph && node
      ? phonePorts(node, graph.edges).map(portHandleId).join(" ")
      : ""
  );
  const fitting = useFittingPorts(id);
  const isStart = useStore(connectionHints, (hints) => hints?.from.node === id);
  if (!node) {
    return null;
  }
  const usedPorts = used.split(" ");
  // Ports nothing is plugged into stay away until a cable could go there.
  const handles = [...new Set([...usedPorts, ...(fitting?.split(" ") ?? [])])];
  const isEmpty = isRadioSourceNode(node) && node.data.radio === null;
  return (
    <>
      <div
        className={cn(
          "bg-card text-card-foreground relative flex items-center rounded-lg border transition-opacity",
          isEmpty && "border-dashed",
          isPlaying && !isLoading && "border-foreground/40",
          (selected || fitting) && "border-ring",
          fitting === "" && !isStart && "opacity-40"
        )}
        style={{
          height: phoneNodeHeight(usedPorts.length),
          width: PHONE_NODE_WIDTH,
        }}
      >
        <button
          aria-label={`Settings of ${nodeLabel(node)}`}
          className="focus-visible:ring-ring/50 absolute inset-0 rounded-[inherit] outline-none focus-visible:ring-3"
          onClick={() => actions.inspectNode(id)}
          type="button"
        />
        <div className="phone-node-body contents rounded-[inherit]">{bodyOf(node)}</div>
      </div>
      <PhonePorts
        handles={handles}
        node={node}
        sourcePosition={sourcePosition}
        targetPosition={targetPosition}
      />
    </>
  );
}
