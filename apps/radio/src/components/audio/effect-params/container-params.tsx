import {
  describeEffect,
  isContainerType,
  isEffectContainer,
  MAX_EFFECT_TREE_DEPTH,
} from "@avoid.quest/media/opendaw";
import type { ContainerEffectConfig } from "@avoid.quest/media/opendaw";
/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { Button, Input, Switch, Toggle } from "@avoid.quest/ui";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import type { ChangeEvent, Dispatch, SetStateAction } from "react";

import { MidiControlWrapper } from "@/components/audio/midi-control-wrapper";
import type { EffectChainConfig, EffectConfig } from "@/lib/audio";
import { newEffect } from "@/lib/audio/effects/new-effect";
import { patchEffect } from "@/lib/channel-effects";

import { EffectPicker } from "../effect-picker";
import { ParamSelect } from "./param-select";
import { ParamSlider } from "./param-slider";
import { PlainParams } from "./plain-params";
import { UniversalParams } from "./universal-params";

type EffectParamsProps = {
  effect: EffectConfig;
  onUpdate: (config: Partial<EffectConfig>) => void;
  deckId?: "deck-a" | "deck-b";
  /** Current position in the effect tree; nested containers keep this depth. */
  depth?: number;
  effectId?: string;
  /**
   * Where MIDI learn targets start, e.g. `node:<nodeId>` in Node mode. DJ
   * decks leave it unset and get `<deckId>:effect:<effectId>`.
   */
  midiTargetPrefix?: string;
};

type ContainerParamsProps = EffectParamsProps & {
  effect: ContainerEffectConfig;
};

const DEFAULT_CROSSOVER_FREQUENCIES = [200, 1000, 5000] as const;
const BAND_COUNTS = [2, 3, 4] as const;
const FREQUENCY_BAND_LABELS = {
  2: ["Low", "High"],
  3: ["Low", "Mid", "High"],
  4: ["Low", "Low Mid", "High Mid", "High"],
} as const;
const MIN_CROSSOVER_FREQUENCY = 20;
const MAX_CROSSOVER_FREQUENCY = 20_000;
const MIN_CROSSOVER_SPACING = 20;

export function canAddNestedEffect(
  depth: number,
  type: EffectConfig["type"]
): boolean {
  return (
    depth < MAX_EFFECT_TREE_DEPTH &&
    (depth + 1 < MAX_EFFECT_TREE_DEPTH || !isContainerType(type))
  );
}

export function resizeFrequencyCrossovers(
  frequencies: readonly number[],
  bandCount: 2 | 3 | 4
): number[] {
  const count = bandCount - 1;
  const result: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const minimum =
      index === 0
        ? MIN_CROSSOVER_FREQUENCY
        : (result[index - 1] ?? MIN_CROSSOVER_FREQUENCY) +
          MIN_CROSSOVER_SPACING;
    const maximum =
      MAX_CROSSOVER_FREQUENCY - (count - index - 1) * MIN_CROSSOVER_SPACING;
    const preferred =
      frequencies[index] ?? DEFAULT_CROSSOVER_FREQUENCIES[index] ?? minimum;
    result.push(
      Math.max(
        minimum,
        Math.min(maximum, Number.isFinite(preferred) ? preferred : minimum)
      )
    );
  }
  return result;
}

function createId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function resizeFrequencyChains(
  chains: readonly EffectChainConfig[],
  bandCount: 2 | 3 | 4,
  createBandId: () => string = () => createId("band")
): EffectChainConfig[] {
  const existing = chains.toSorted((a, b) => a.order - b.order);
  const createBand = (): EffectChainConfig => ({
    effects: [],
    gain: 1,
    id: createBandId(),
    muted: false,
    name: "",
    order: 0,
    pan: 0,
    solo: false,
  });
  const low = existing[0] ?? createBand();
  const high =
    existing.length > 1 ? (existing.at(-1) ?? createBand()) : createBand();
  const middleCount = bandCount - 2;
  const middle = existing.slice(1, -1).slice(0, middleCount);
  while (middle.length < middleCount) {
    middle.push(createBand());
  }
  return [low, ...middle, high].map((chain, order) => ({
    ...chain,
    name: FREQUENCY_BAND_LABELS[bandCount][order] ?? chain.name,
    order,
  }));
}

export function getChainMidiTargetPrefix(
  deckId: "deck-a" | "deck-b" | undefined,
  effectId: string,
  chainId: string,
  parentPrefix?: string
): string | undefined {
  const prefix =
    parentPrefix ?? (deckId ? `${deckId}:effect:${effectId}` : undefined);
  return prefix ? `${prefix}:chain:${chainId}` : undefined;
}

function nestedMidiTargetPrefix(
  deckId: "deck-a" | "deck-b" | undefined,
  effectId: string,
  chainId: string,
  childId: string,
  parentPrefix?: string
): string | undefined {
  const prefix = getChainMidiTargetPrefix(
    deckId,
    effectId,
    chainId,
    parentPrefix
  );
  return prefix ? `${prefix}:effect:${childId}` : undefined;
}

function CrossoverSlider({
  effect,
  frequency,
  index,
  onUpdate,
}: {
  effect: Extract<ContainerEffectConfig, { type: "FrequencySplit" }>;
  frequency: number;
  index: number;
  onUpdate: (config: Partial<EffectConfig>) => void;
}) {
  const previous = effect.crossoverFrequencies[index - 1];
  const next = effect.crossoverFrequencies[index + 1];
  function updateFrequency(value: number) {
    const crossoverFrequencies = [...effect.crossoverFrequencies];
    crossoverFrequencies[index] = value;
    onUpdate({ crossoverFrequencies });
  }

  return (
    <ParamSlider
      defaultValue={DEFAULT_CROSSOVER_FREQUENCIES[index]}
      formatKey="frequency"
      label={`Crossover ${index + 1}`}
      max={next === undefined ? 20_000 : next - 20}
      min={previous === undefined ? 20 : previous + 20}
      onChange={updateFrequency}
      step={1}
      value={frequency}
    />
  );
}

function NestedEffectRow({
  chain,
  child,
  deckId,
  depth,
  effectId,
  midiTargetPrefix,
  updateChain,
}: {
  chain: EffectChainConfig;
  child: EffectConfig;
  deckId?: "deck-a" | "deck-b";
  depth: number;
  effectId: string;
  midiTargetPrefix?: string;
  updateChain: (chainId: string, update: Partial<EffectChainConfig>) => void;
}) {
  function remove() {
    updateChain(chain.id, {
      effects: chain.effects
        .filter((item) => item.id !== child.id)
        .map((item, order) => ({ ...item, order })),
    });
  }

  function update(config: Partial<EffectConfig>) {
    updateChain(chain.id, {
      effects: chain.effects.map((item) =>
        item.id === child.id ? patchEffect(item, config) : item
      ),
    });
  }

  return (
    // oxlint-disable-next-line no-use-before-define -- the two hold each other, as an effect can hold effects
    <NestedEffect
      deckId={deckId}
      depth={depth + 1}
      effect={child}
      midiTargetPrefix={nestedMidiTargetPrefix(
        deckId,
        effectId,
        chain.id,
        child.id,
        midiTargetPrefix
      )}
      onRemove={remove}
      onUpdate={update}
    />
  );
}

function ChainEditor({
  chain,
  deckId,
  depth,
  effect,
  effectId,
  midiTargetPrefix,
  pickerChainId,
  setPickerChainId,
  updateChain,
  updateChains,
}: {
  chain: EffectChainConfig;
  deckId?: "deck-a" | "deck-b";
  depth: number;
  effect: ContainerEffectConfig;
  effectId: string;
  midiTargetPrefix?: string;
  pickerChainId: string | null;
  setPickerChainId: Dispatch<SetStateAction<string | null>>;
  updateChain: (chainId: string, update: Partial<EffectChainConfig>) => void;
  updateChains: (chains: EffectChainConfig[]) => void;
}) {
  const targetPrefix = getChainMidiTargetPrefix(
    deckId,
    effectId,
    chain.id,
    midiTargetPrefix
  );
  const [newChain] = newEffect(effect.type, "").chains;
  function updateName(event: ChangeEvent<HTMLInputElement>) {
    updateChain(chain.id, { name: event.target.value });
  }

  function removeChain() {
    updateChains(
      effect.chains
        .filter((item) => item.id !== chain.id)
        .map((item, order) => ({ ...item, order }))
    );
  }

  function updateGain(gain: number) {
    updateChain(chain.id, { gain });
  }

  function updatePan(pan: number) {
    updateChain(chain.id, { pan });
  }

  function updateMuted(muted: boolean) {
    updateChain(chain.id, { muted });
  }

  function updateSolo(solo: boolean) {
    updateChain(chain.id, { solo });
  }

  function openPicker() {
    setPickerChainId(chain.id);
  }

  function closePicker() {
    setPickerChainId(null);
  }

  function addEffect(type: EffectConfig["type"]) {
    if (!canAddNestedEffect(depth, type)) {
      return;
    }
    const child = newEffect(type, createId("effect"), chain.effects.length);
    updateChain(chain.id, { effects: [...chain.effects, child] });
    setPickerChainId(null);
  }
  const gainSlider = (ghostValue?: number) => (
    <ParamSlider
      defaultValue={newChain?.gain}
      formatKey="linearGain"
      ghostValue={ghostValue}
      label="Branch gain"
      max={4}
      min={0}
      onChange={updateGain}
      step={0.01}
      value={chain.gain}
    />
  );
  const panSlider = (ghostValue?: number) => (
    <ParamSlider
      defaultValue={0}
      formatKey="pan"
      ghostValue={ghostValue}
      label="Branch pan"
      max={1}
      min={-1}
      onChange={updatePan}
      step={0.01}
      value={chain.pan}
    />
  );

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex items-center gap-2 font-medium">
        <Input
          aria-label="Chain name"
          className="h-8"
          disabled={effect.type !== "AudioEffectComposite"}
          onChange={updateName}
          value={chain.name}
        />
        {effect.type === "AudioEffectComposite" && effect.chains.length > 1 ? (
          <Button
            aria-label={`Remove ${chain.name || "chain"}`}
            onClick={removeChain}
            size="icon-sm"
            variant="ghost"
          >
            <XIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {targetPrefix ? (
          <MidiControlWrapper targetId={`${targetPrefix}:gain`}>
            {gainSlider}
          </MidiControlWrapper>
        ) : (
          gainSlider()
        )}
        {targetPrefix ? (
          <MidiControlWrapper targetId={`${targetPrefix}:pan`}>
            {panSlider}
          </MidiControlWrapper>
        ) : (
          panSlider()
        )}
      </div>

      <div className="flex gap-2">
        <Toggle onPressedChange={updateMuted} pressed={chain.muted} size="sm">
          Mute
        </Toggle>
        <Toggle onPressedChange={updateSolo} pressed={chain.solo} size="sm">
          Solo
        </Toggle>
      </div>

      <div className="space-y-2">
        {[...chain.effects]
          .toSorted((a, b) => a.order - b.order)
          .map((child) => (
            <NestedEffectRow
              chain={chain}
              child={child}
              deckId={deckId}
              depth={depth}
              effectId={effectId}
              key={child.id}
              midiTargetPrefix={midiTargetPrefix}
              updateChain={updateChain}
            />
          ))}
        {depth < MAX_EFFECT_TREE_DEPTH ? (
          <Button
            className="w-full"
            onClick={openPicker}
            size="sm"
            variant="outline"
          >
            <PlusIcon className="size-3.5" />
            Add nested effect
          </Button>
        ) : null}
      </div>

      {pickerChainId === chain.id ? (
        <EffectPicker
          allowContainers={depth + 1 < MAX_EFFECT_TREE_DEPTH}
          onClose={closePicker}
          onSelect={addEffect}
        />
      ) : null}
    </div>
  );
}

function ContainerParams({
  effect,
  onUpdate,
  deckId,
  depth = 0,
  effectId,
  midiTargetPrefix,
}: ContainerParamsProps) {
  const [pickerChainId, setPickerChainId] = useState<string | null>(null);

  function updateChains(chains: EffectChainConfig[]) {
    onUpdate({ chains });
  }

  function updateChain(chainId: string, update: Partial<EffectChainConfig>) {
    updateChains(
      effect.chains.map((chain) =>
        chain.id === chainId ? { ...chain, ...update } : chain
      )
    );
  }

  function addChain() {
    const order = effect.chains.length;
    updateChains([
      ...effect.chains,
      {
        effects: [],
        gain: 1,
        id: createId("chain"),
        muted: false,
        name: `Chain ${order + 1}`,
        order,
        pan: 0,
        solo: false,
      },
    ]);
  }

  function updateFrequencyBandCount(value: string) {
    const bandCount = BAND_COUNTS.find((count) => String(count) === value);
    if (effect.type !== "FrequencySplit" || !bandCount) {
      return;
    }
    onUpdate({
      chains: resizeFrequencyChains(effect.chains, bandCount),
      crossoverFrequencies: resizeFrequencyCrossovers(
        effect.crossoverFrequencies,
        bandCount
      ),
    });
  }

  return (
    <div className="space-y-4">
      {effect.type === "FrequencySplit" && (
        <ParamSelect
          label="Bands"
          onChange={updateFrequencyBandCount}
          options={[
            { label: "2 bands", value: "2" },
            { label: "3 bands", value: "3" },
            { label: "4 bands", value: "4" },
          ]}
          value={String(effect.chains.length)}
        />
      )}
      {effect.type === "FrequencySplit" &&
        effect.crossoverFrequencies.map((frequency, index) => (
          <CrossoverSlider
            effect={effect}
            frequency={frequency}
            index={index}
            key={`crossover-${effect.chains[index + 1]?.id}`}
            onUpdate={onUpdate}
          />
        ))}

      {[...effect.chains]
        .toSorted((a, b) => a.order - b.order)
        .map((chain) => (
          <ChainEditor
            chain={chain}
            deckId={deckId}
            depth={depth}
            effect={effect}
            effectId={effectId ?? effect.id}
            key={chain.id}
            midiTargetPrefix={midiTargetPrefix}
            pickerChainId={pickerChainId}
            setPickerChainId={setPickerChainId}
            updateChain={updateChain}
            updateChains={updateChains}
          />
        ))}

      {effect.type === "AudioEffectComposite" && (
        <Button
          className="w-full"
          onClick={addChain}
          size="sm"
          variant="outline"
        >
          <PlusIcon className="size-3.5" />
          Add parallel chain
        </Button>
      )}

      <UniversalParams
        deckId={deckId}
        effect={effect}
        effectId={effectId}
        midiTargetPrefix={midiTargetPrefix}
        onUpdate={onUpdate}
      />
    </div>
  );
}

/** Every setting of an effect, with those of the effects in it. */
export function EffectParams({ effect, ...props }: EffectParamsProps) {
  return isEffectContainer(effect) ? (
    <ContainerParams effect={effect} {...props} />
  ) : (
    <PlainParams
      deckId={props.deckId}
      effect={effect}
      effectId={props.effectId}
      midiTargetPrefix={props.midiTargetPrefix}
      onUpdate={props.onUpdate}
    />
  );
}

function NestedEffect({
  effect,
  deckId,
  depth,
  onRemove,
  onUpdate,
  midiTargetPrefix,
}: {
  effect: EffectConfig;
  deckId?: "deck-a" | "deck-b";
  depth: number;
  onRemove: () => void;
  onUpdate: (config: Partial<EffectConfig>) => void;
  midiTargetPrefix?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const effectName = describeEffect(effect.type).name;
  function toggleExpanded() {
    setExpanded((value) => !value);
  }

  function updateEnabled(enabled: boolean) {
    onUpdate({ enabled });
  }

  return (
    <div className="bg-background/70 rounded-md border">
      <div className="flex items-center gap-2 p-2">
        <Button
          aria-expanded={expanded}
          // oxlint-disable-next-line shadcn/no-restyle -- kit: a small Button keeps 10 px at its ends; this one is a heading, as far from its box as the switch beside it. Tighter ends would replace this.
          className="flex-1 justify-start px-2"
          onClick={toggleExpanded}
          size="sm"
          variant="ghost"
        >
          {expanded ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
          {effectName}
        </Button>
        <Switch
          aria-label={`${effectName} enabled`}
          checked={effect.enabled}
          onCheckedChange={updateEnabled}
        />
        <Button
          aria-label={`Remove ${effectName}`}
          onClick={onRemove}
          size="icon-sm"
          variant="ghost"
        >
          <XIcon className="size-3.5" />
        </Button>
      </div>
      {expanded ? (
        <div className="space-y-4 border-t p-3">
          <EffectParams
            deckId={deckId}
            depth={depth}
            effect={effect}
            effectId={effect.id}
            midiTargetPrefix={midiTargetPrefix}
            onUpdate={onUpdate}
          />
        </div>
      ) : null}
    </div>
  );
}
