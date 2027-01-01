import { useSelector } from "@tanstack/react-store";
import type { ReactNode } from "react";

import {
  knobTravel,
  optionValue,
} from "@/components/audio/effect-params/parameter-control";
import {
  bodyControls,
  isTwoSided,
} from "@/components/audio/effect-params/parameter-rows";
import type { BodyControl } from "@/components/audio/effect-params/parameter-rows";
import type { EffectConfig, EffectType } from "@/lib/audio";
import { nodeMidiTargetPrefix } from "@/lib/midi/node-midi-actions";
import { getNodeDefinition } from "@/lib/node-graph/catalogue";
import { setEffectParams } from "@/lib/node-graph/graph-edits";
import {
  commitNodeGraph,
  nodeStore,
  snapshotNodeGraph,
} from "@/lib/node-graph/node-store";
import { resetEffect } from "@/lib/node-graph/palette";
import type { EffectNodeType } from "@/lib/node-graph/schema";
import { nodeBypasses } from "@/lib/node-playback";

import { BypassedLabel } from "./bypassed-badge";
import type { FlowNode, FlowNodeProps } from "./flow-adapter";
import {
  controlName,
  MAX_CONTROL_COLUMNS,
  ModuleControls,
  ModuleFrame,
  ModuleHeader,
  ModuleKnob,
  ModulePorts,
  ModuleSelect,
  ModuleSwitch,
  moduleWidth,
} from "./module-frame";
import { useNodeActions } from "./node-actions";
import { nodeIcon } from "./node-icons";

type EffectNodeData = { effect: EffectConfig };
export type EffectFlowNode = FlowNode<EffectNodeData, EffectNodeType>;

const MIN_EFFECT_COLUMNS = 3;

export function effectNodeWidth(type: EffectType): number {
  return moduleWidth(
    bodyControls(type, MAX_CONTROL_COLUMNS).length,
    MIN_EFFECT_COLUMNS
  );
}

function BodyControlView({
  control: { label, parameter },
  effect,
  title,
  onChange,
  onStep,
}: {
  control: BodyControl;
  effect: EffectConfig;
  title: string;
  onChange: (patch: Partial<EffectConfig>) => void;
  onStep: (patch: Partial<EffectConfig>) => void;
}) {
  const { description, key } = parameter;
  const value: unknown = Reflect.get(effect, key) ?? parameter.rest;
  const name = controlName(title, label);
  const patch = (next: unknown): Partial<EffectConfig> => ({ [key]: next });
  if (parameter.kind === "choice") {
    return (
      <ModuleSelect
        label={label}
        name={name}
        onChange={(next) => onStep(patch(optionValue(parameter, next)))}
        options={parameter.options.map((option) => ({
          label: option.name,
          value: String(option.value),
        }))}
        value={String(value)}
      />
    );
  }
  if (parameter.kind === "switch") {
    return (
      <ModuleSwitch
        checked={value === true}
        description={description}
        label={label}
        name={name}
        onChange={(checked) => onStep(patch(checked))}
      />
    );
  }
  if (typeof value !== "number") {
    return null;
  }
  const band = `${parameter.part}.enabled`;
  const isBandOff = Reflect.get(effect, band) === false;
  return (
    <ModuleKnob
      bipolar={isTwoSided(parameter)}
      defaultValue={parameter.rest}
      description={description}
      format={parameter.text}
      label={label}
      mapping={knobTravel(parameter)}
      max={parameter.max}
      midiTargetId={`${nodeMidiTargetPrefix(effect.id)}:${key}`}
      min={parameter.min}
      name={name}
      isDimmed={isBandOff}
      onChange={(next) =>
        onChange({ ...patch(next), ...(isBandOff && { [band]: true }) })
      }
      step={parameter.step}
      value={value}
    />
  );
}

export type EffectNodeBodyProps = {
  effect: EffectConfig;
  minHeight?: number;
  selected?: boolean;
  bypassed?: string | undefined;
  onChange: (patch: Partial<EffectConfig>) => void;
  onStep: (patch: Partial<EffectConfig>) => void;
  onRelease: () => void;
  onRemove: () => void;
  onInspect?: () => void;
  onSwap?: () => void;
  controls?: { columns: number; node: ReactNode };
};

export function EffectNodeBody({
  effect,
  minHeight,
  selected = false,
  bypassed,
  onChange,
  onStep,
  onRelease,
  onRemove,
  onInspect,
  onSwap,
  controls: custom,
}: EffectNodeBodyProps) {
  const title = getNodeDefinition(effect.type).name;
  const controls = custom ? [] : bodyControls(effect.type, MAX_CONTROL_COLUMNS);
  return (
    <ModuleFrame
      minHeight={minHeight}
      on={effect.enabled}
      selected={selected}
      width={moduleWidth(
        custom?.columns ?? controls.length,
        MIN_EFFECT_COLUMNS
      )}
    >
      <ModuleHeader
        badge={bypassed ? <BypassedLabel why={bypassed} /> : null}
        enabled={effect.enabled}
        icon={nodeIcon(effect.type)}
        on={effect.enabled}
        onEnabledChange={(enabled) => onStep({ enabled })}
        onInspect={onInspect}
        onRemove={onRemove}
        onReset={() => onStep(resetEffect(effect))}
        onSwap={onSwap}
        title={title}
      />
      <ModuleControls onRelease={onRelease}>
        {custom?.node}
        {controls.map((control) => (
          <BodyControlView
            control={control}
            effect={effect}
            key={control.parameter.key}
            onChange={onChange}
            onStep={onStep}
            title={title}
          />
        ))}
      </ModuleControls>
    </ModuleFrame>
  );
}

export function EffectNode({
  id,
  data,
  selected,
}: FlowNodeProps<EffectFlowNode>) {
  const actions = useNodeActions();
  const bypassed = useSelector(nodeBypasses, (state) => state[id]);
  const { effect } = data;
  const commit = (patch: Partial<EffectConfig>, step: boolean) => {
    commitNodeGraph(
      (graph) => setEffectParams(graph, id, patch),
      nodeStore,
      step ? "snapshot" : undefined
    );
  };
  return (
    <>
      <EffectNodeBody
        bypassed={bypassed}
        effect={effect}
        onChange={(patch) => commit(patch, false)}
        onInspect={() => actions.inspectNode(id)}
        onRelease={() => snapshotNodeGraph()}
        onRemove={() => actions.removeNode(id)}
        onStep={(patch) => commit(patch, true)}
        onSwap={() => actions.swapEffect(id)}
        selected={selected}
      />
      <ModulePorts
        title={getNodeDefinition(effect.type).name}
        type={effect.type}
      />
    </>
  );
}
