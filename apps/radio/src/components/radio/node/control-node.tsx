/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes handlers */
import { Button } from "@avoid.quest/ui";
import { useSelector } from "@tanstack/react-store";
import { useEffect, useRef } from "react";
import type { KeyboardEvent } from "react";

import { getMidiControl } from "@/lib/midi";
import { findPort, getNodeDefinition } from "@/lib/node-graph/catalogue";
import { modulationFields } from "@/lib/node-graph/modulation-fields";
import { setModulatorParams } from "@/lib/node-graph/modulation-parameters";
import {
  gateModulator,
  modulationReadouts,
  runModulation,
} from "@/lib/node-graph/modulation-runtime";
import { MODULATION_DATA_SCHEMAS } from "@/lib/node-graph/modulation-schema";
import type {
  ModulationNodeType,
  ModulationSpec,
} from "@/lib/node-graph/modulation-schema";
import {
  commitNodeGraph,
  nodeStore,
  snapshotNodeGraph,
} from "@/lib/node-graph/node-store";
import type { NodeStore } from "@/lib/node-graph/node-store";

import type { FlowNode, FlowNodeProps } from "./flow-adapter";
import { CurveEditor, StepsEditor } from "./modulation-editors";
import {
  controlName,
  ModuleControls,
  ModuleFrame,
  ModuleHeader,
  ModuleKnob,
  ModulePorts,
  ModuleSelect,
  ModuleSwitch,
} from "./module-frame";
import { useNodeActions } from "./node-actions";
import { nodeIcon } from "./node-icons";
import { useNodeVisibility } from "./use-node-visibility";

export const CONTROL_NODE_WIDTH = 320;
type ControlFlowNode = FlowNode<ModulationSpec["data"], ModulationNodeType>;

function ModulationMonitor({ id, bipolar }: { id: string; bipolar: boolean }) {
  const { ref, visible } = useNodeVisibility<HTMLDivElement>();
  const readouts = {
    get: () => modulationReadouts.state,
    subscribe: (listener: (value: typeof modulationReadouts.state) => void) =>
      visible
        ? modulationReadouts.subscribe(() => listener(modulationReadouts.state))
        : { unsubscribe: () => undefined },
  };
  const value = useSelector(readouts, (state) => state.values[id] ?? 0);
  const status = useSelector(readouts, (state) => state.status);
  const error = useSelector(readouts, (state) =>
    state.status === "running" ? null : state.error
  );
  const backend = useSelector(readouts, (state) => state.backends[id]);
  const nativeWarning = useSelector(readouts, (state) => state.nativeWarning);
  const needsRetry = Boolean(
    error || nativeWarning || backend === "unavailable"
  );
  const samples = useRef<number[]>([]);
  const line = useRef<SVGPolylineElement>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the trace, which is drawn past React as each value comes in
  useEffect(() => {
    if (!visible) {
      return;
    }
    samples.current.push(value);
    if (samples.current.length > 64) {
      samples.current.shift();
    }
    line.current?.setAttribute(
      "points",
      samples.current
        .map(
          (sample, index) =>
            `${(index / 63) * 288},${36 - (bipolar ? (sample + 1) / 2 : sample) * 32}`
        )
        .join(" ")
    );
  }, [value, bipolar, visible]);
  return (
    <div className="w-full px-2 pb-2" ref={ref}>
      <div className="text-muted-foreground text-2xs flex items-center justify-between">
        <span>
          Output{" "}
          <output
            aria-label="Modulation output"
            className="text-foreground font-mono"
            title={backend ? `Engine: ${backend}` : undefined}
          >
            {value.toFixed(3)}
          </output>
        </span>
        {status === "running" && !needsRetry ? (
          <span>Running</span>
        ) : (
          <Button onClick={runModulation} size="sm" variant="ghost">
            {needsRetry ? "Retry modulation" : "Start modulation"}
          </Button>
        )}
      </div>
      <svg
        aria-label="Live modulation trace"
        className="bg-muted/30 text-primary h-10 w-full rounded"
        role="img"
        viewBox="0 0 288 40"
      >
        <title>Live modulation output</title>
        <path
          d={`M0 ${bipolar ? 20 : 36}H288`}
          opacity={0.2}
          stroke="currentColor"
        />
        <polyline
          fill="none"
          ref={line}
          stroke="currentColor"
          strokeWidth={1.5}
        />
      </svg>
      {error ? (
        <p className="text-destructive mt-1 text-xs break-words">{error}</p>
      ) : null}
      {backend === "unavailable" ? (
        <p className="text-warning mt-1 text-xs">
          {nativeWarning ?? "This modulator is unavailable in this browser."}
        </p>
      ) : null}
    </div>
  );
}

function ModulationGate({ id, hold }: { id: string; hold: boolean }) {
  const release = () => gateModulator(id, false);
  const keyGate = (event: KeyboardEvent, on: boolean) => {
    if (event.key !== " " && event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    if (!(on && event.repeat)) {
      gateModulator(id, on);
    }
  };
  return (
    <div className="flex items-center gap-2 px-2 pb-2">
      <Button
        onBlur={release}
        onKeyDown={(event) => keyGate(event, true)}
        onKeyUp={(event) => keyGate(event, false)}
        onLostPointerCapture={release}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          gateModulator(id, true);
        }}
        onPointerUp={release}
        size="sm"
        variant="outline"
      >
        {hold ? "Hold gate" : "Trigger / reset"}
      </Button>
      <span className="text-muted-foreground text-2xs">
        or connect Clock / MIDI gate
      </span>
    </div>
  );
}

export function ModulationControls({
  node,
  store = nodeStore,
}: {
  node: ModulationSpec;
  store?: NodeStore;
}) {
  const title = getNodeDefinition(node.type).name;
  const valueOf = (key: string): unknown => Reflect.get(node.data, key);
  const commit = (patch: Record<string, unknown>, step = false) =>
    commitNodeGraph(
      (graph) => setModulatorParams(graph, node.id, patch),
      store,
      step ? "snapshot" : undefined
    );
  const fields = modulationFields(node);
  const gated = findPort(node.type, "in", "control", "gate") !== undefined;
  return (
    <>
      <div className="flex flex-wrap items-start gap-x-2 gap-y-3 px-2 py-2">
        {fields.map((field) => {
          const name = controlName(title, field.label);
          if (field.kind === "select") {
            return (
              <ModuleSelect
                key={field.key}
                label={field.label}
                name={name}
                onChange={(value) => commit({ [field.key]: value }, true)}
                options={field.options}
                value={String(valueOf(field.key))}
              />
            );
          }
          if (field.kind === "toggle") {
            return (
              <ModuleSwitch
                checked={Boolean(valueOf(field.key))}
                key={field.key}
                label={field.label}
                name={name}
                onChange={(value) => commit({ [field.key]: value }, true)}
              />
            );
          }
          return (
            <ModuleKnob
              bipolar={field.min < 0}
              format={(value) =>
                field.step === 1
                  ? String(Math.round(value))
                  : value.toFixed(value < 1 ? 3 : 2)
              }
              key={field.key}
              label={field.label}
              max={field.max}
              midiTargetId={`node:${node.id}:${field.key}`}
              min={field.min}
              name={name}
              onChange={(value) => commit({ [field.key]: value })}
              scale={field.scale}
              step={field.step}
              value={Number(valueOf(field.key))}
            />
          );
        })}
      </div>
      {gated ? (
        <ModulationGate
          hold={node.type === "envelope" || node.type === "multiEnvelope"}
          id={node.id}
        />
      ) : null}
      {node.type === "steps" ? (
        <StepsEditor
          onChange={(steps) => commit({ values: steps })}
          values={node.data.values}
        />
      ) : null}
      {node.type === "curve" || node.type === "multiEnvelope" ? (
        <CurveEditor
          onChange={(points) => commit({ points })}
          points={node.data.points}
        />
      ) : null}
      {node.type === "midiIn" ? (
        <div className="px-2 pb-2">
          <Button
            onClick={() => {
              runModulation();
              void getMidiControl().connect();
            }}
            size="sm"
            variant="outline"
          >
            Connect MIDI
          </Button>
          <p className="text-muted-foreground text-2xs mt-1">
            Channels are 0–15. MIDI settings must be enabled.
          </p>
        </div>
      ) : null}
      {node.type === "follower" ? (
        <p className="text-muted-foreground text-2xs px-2 pb-2">
          Connect audio to In. Detects stereo energy at the connected routing
          tap.
        </p>
      ) : null}
      {"sync" in node.data ? (
        <details className="text-muted-foreground text-2xs px-2 pb-2">
          <summary className="focus-visible:outline-ring cursor-pointer rounded-sm focus-visible:outline">
            Timing help
          </summary>
          <p className="pt-1">
            Free Hz adds to Sync. Set Free Hz to 0 for tempo-only timing.
          </p>
        </details>
      ) : null}
      <ModulationMonitor bipolar={node.data.bipolar} id={node.id} />
    </>
  );
}

export function ControlNode({
  id,
  type,
  data,
  selected,
}: FlowNodeProps<ControlFlowNode>) {
  const actions = useNodeActions();
  // oxlint-disable-next-line typescript/consistent-type-assertions -- the canvas hands over the id, type and data of one node of the patch
  const node = { data, id, type } as ModulationSpec;
  const title = getNodeDefinition(type).name;
  return (
    <>
      <ModuleFrame
        on={data.enabled}
        selected={selected}
        width={CONTROL_NODE_WIDTH}
      >
        <ModuleHeader
          enabled={data.enabled}
          icon={nodeIcon(type)}
          on={data.enabled}
          onEnabledChange={(enabled) =>
            commitNodeGraph(
              (graph) => setModulatorParams(graph, id, { enabled }),
              nodeStore,
              "snapshot"
            )
          }
          onInspect={() => actions.inspectNode(id)}
          onRemove={() => actions.removeNode(id)}
          onReset={() =>
            commitNodeGraph(
              (graph) =>
                setModulatorParams(
                  graph,
                  id,
                  MODULATION_DATA_SCHEMAS[type].parse({})
                ),
              nodeStore,
              "snapshot"
            )
          }
          title={title}
        />
        <ModuleControls onRelease={() => snapshotNodeGraph()}>
          <div className="w-full">
            <ModulationControls node={node} />
          </div>
        </ModuleControls>
      </ModuleFrame>
      <ModulePorts title={title} type={type} />
    </>
  );
}
