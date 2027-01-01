/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */

import { paramFormatters } from "@/components/audio/effect-params/param-definitions";
import { nodeMidiTargetPrefix } from "@/lib/midi/node-midi-actions";
import { getNodeDefinition } from "@/lib/node-graph/catalogue";
import { setNativeParams } from "@/lib/node-graph/graph-edits";
import type { NativeParams } from "@/lib/node-graph/graph-edits";
import { NATIVE_PARAM_RANGES } from "@/lib/node-graph/modulation-parameters";
import type { NativeParamRange } from "@/lib/node-graph/modulation-parameters";
import {
  commitNodeGraph,
  nodeStore,
  snapshotNodeGraph,
} from "@/lib/node-graph/node-store";
import { graphNodeSchema, isNativeNode } from "@/lib/node-graph/schema";
import type { NativeNode, NativeNodeType } from "@/lib/node-graph/schema";

import type { FlowNode, FlowNodeProps } from "./flow-adapter";
import {
  controlName,
  ModuleControls,
  ModuleFader,
  ModuleFrame,
  ModuleHeader,
  ModuleKnob,
  ModulePorts,
  ModuleSelect,
  moduleWidth,
} from "./module-frame";
import { useNodeActions } from "./node-actions";
import { nodeIcon } from "./node-icons";

/**
 * Native Strip Nodes
 *
 * Filter, Pan, Gain and Crossfade: no effects runtime, so no enable switch
 * and no backend badge. Filter and Pan land on the lane's own BiquadFilter and
 * StereoPanner right after the station; Gain is a level trim on the path, and
 * Crossfade one on the cables into it.
 */

export type NativeFlowNode = FlowNode<NativeNode["data"], NativeNodeType>;

/** A short header needs less room than an effect's switch and badge. */
const MIN_NATIVE_COLUMNS = 2;

const FILTER_TYPES = [
  { label: "Low-pass", short: "Low", value: "lowpass" },
  { label: "High-pass", short: "High", value: "highpass" },
] as const;

function defaultsOf(type: NativeNodeType): NativeParams {
  const node = graphNodeSchema.parse({
    data: {},
    id: "defaults",
    position: { x: 0, y: 0 },
    type,
  });
  return isNativeNode(node) ? node.data : {};
}

type Controls = {
  node: NativeNode;
  title: string;
  onChange: (patch: NativeParams) => void;
  onStep: (patch: NativeParams) => void;
};

const FORMATS: Record<NativeParamRange["key"], (value: number) => string> = {
  frequency: paramFormatters.frequency,
  gainDb: paramFormatters.gain,
  pan: paramFormatters.pan,
  position: (value) => `${Math.round(value * 100)}%`,
  Q: paramFormatters.q,
};

const DEFAULTS: Record<NativeParamRange["key"], number> = {
  frequency: 1000,
  gainDb: 0,
  pan: 0,
  position: 0.5,
  Q: 1,
};

/**
 * A node's type select, if it has one, then a knob per native param, each
 * MIDI-learnable as `node:<nodeId>:<key>`. The node body and the inspector
 * share them.
 */
export function NativeControls({ node, title, onChange, onStep }: Controls) {
  const name = (label: string) => controlName(title, label);
  const midiTargetId = (key: string) =>
    `${nodeMidiTargetPrefix(node.id)}:${key}`;
  if (node.type === "crossfade") {
    return (
      <ModuleFader
        defaultValue={DEFAULTS.position}
        ends={["A", "B"]}
        format={FORMATS.position}
        midiTargetId={midiTargetId("position")}
        name={name("Position")}
        onChange={(position) => onChange({ position })}
        value={node.data.position}
      />
    );
  }
  const valueOf = (key: NativeParamRange["key"]): number => {
    const value: unknown = Reflect.get(node.data, key);
    return typeof value === "number" ? value : DEFAULTS[key];
  };
  return (
    <>
      {node.type === "filter" ? (
        <ModuleSelect
          label="Type"
          name={name("Type")}
          onChange={(type) =>
            onStep({ type: type === "highpass" ? "highpass" : "lowpass" })
          }
          options={FILTER_TYPES}
          value={node.data.type}
        />
      ) : null}
      {NATIVE_PARAM_RANGES[node.type].map((range) => (
        <ModuleKnob
          bipolar={range.min < 0 && range.max > 0}
          defaultValue={DEFAULTS[range.key]}
          format={FORMATS[range.key]}
          key={range.key}
          label={range.label}
          max={range.max}
          midiTargetId={midiTargetId(range.key)}
          min={range.min}
          name={name(range.label)}
          onChange={(value) => onChange({ [range.key]: value })}
          scale={range.scale}
          step={range.step}
          value={valueOf(range.key)}
        />
      ))}
    </>
  );
}

const COLUMNS: Record<NativeNodeType, number> = {
  crossfade: 3,
  filter: 3,
  gain: 1,
  pan: 1,
};

export type NativeNodeBodyProps = {
  node: NativeNode;
  selected?: boolean;
  onChange: (patch: NativeParams) => void;
  onStep: (patch: NativeParams) => void;
  onRelease: () => void;
  onRemove: () => void;
  /** Opens the node in the inspector. */
  onInspect?: () => void;
};

export function NativeNodeBody({
  node,
  selected = false,
  onChange,
  onStep,
  onRelease,
  onRemove,
  onInspect,
}: NativeNodeBodyProps) {
  const title = getNodeDefinition(node.type).name;
  return (
    <ModuleFrame
      on={false}
      selected={selected}
      width={moduleWidth(COLUMNS[node.type], MIN_NATIVE_COLUMNS)}
    >
      <ModuleHeader
        icon={nodeIcon(node.type)}
        on={false}
        onInspect={onInspect}
        onRemove={onRemove}
        onReset={() => onStep(defaultsOf(node.type))}
        title={title}
      />
      <ModuleControls onRelease={onRelease}>
        <NativeControls
          node={node}
          onChange={onChange}
          onStep={onStep}
          title={title}
        />
      </ModuleControls>
    </ModuleFrame>
  );
}

/** A native node on the canvas: its body plus its ports. */
export function NativeStripNode({
  id,
  type,
  data,
  selected,
}: FlowNodeProps<NativeFlowNode>) {
  const actions = useNodeActions();
  // oxlint-disable-next-line typescript/consistent-type-assertions -- the canvas hands over the id, type and data of one node of the patch
  const node = { data, id, type } as NativeNode;
  const commit = (patch: NativeParams, step: boolean) => {
    commitNodeGraph(
      (graph) => setNativeParams(graph, id, patch),
      nodeStore,
      step ? "snapshot" : undefined
    );
  };
  return (
    <>
      <NativeNodeBody
        node={node}
        onChange={(patch) => commit(patch, false)}
        onInspect={() => actions.inspectNode(id)}
        onRelease={() => snapshotNodeGraph()}
        onRemove={() => actions.removeNode(id)}
        onStep={(patch) => commit(patch, true)}
        selected={selected}
      />
      <ModulePorts title={getNodeDefinition(type).name} type={type} />
    </>
  );
}

/** How wide a native node body draws. */
export function nativeNodeWidth(type: NativeNodeType): number {
  return moduleWidth(COLUMNS[type], MIN_NATIVE_COLUMNS);
}
