import { describeEffect, WRAPPER_PARAMETERS } from "@avoid.quest/media/opendaw";
import type { EffectParameter } from "@avoid.quest/media/opendaw";

import type { EffectType } from "@/lib/audio";

export type ParameterRow = {
  title?: string;
  /** Closed until somebody opens it. */
  isFolded?: boolean;
  parameters: readonly EffectParameter[];
};

type Rule = Omit<ParameterRow, "parameters"> & { keys: RegExp };

/**
 * Which controls sit together, by what openDAW calls them. No rule names an
 * effect, so one that comes with the next openDAW is laid out as well.
 */
const FIRST: readonly Rule[] = [{ keys: /^delay/u, title: "Time" }];
const AFTER_THE_REST: readonly Rule[] = [
  { keys: /^(?:env)?(?:attack|hold|release)$/iu, title: "Envelope" },
  { keys: /^(?:inputgain|makeup|mix)$/u, title: "Gain" },
  { keys: /^(?:auto|lookahead)/u, title: "Auto" },
  { keys: /^carrier/u, title: "Carrier" },
  { keys: /^modulator(?:Min|Max)/u, title: "Modulator" },
  { keys: /^(?:lfo|excursion)/u, title: "Modulation" },
  { keys: /^(?:offset|channelOffset)$/u, title: "Phase" },
  { keys: /^(?:invert|swap)/u, title: "Channels" },
  { isFolded: true, keys: /Diffusion/u, title: "Diffusion" },
  { isFolded: true, keys: /^pre(?:Sync|Millis)/u, title: "Pre-delay" },
  { isFolded: true, keys: /^q(?:Start|End)$/u, title: "Filter bank" },
  { isFolded: true, keys: /^(?:dry|wet)$/u, title: "Levels" },
];

const KINDS = ["choice", "number", "switch"];

const inOrder = (parameters: readonly EffectParameter[]) =>
  parameters.toSorted(
    (one, other) => KINDS.indexOf(one.kind) - KINDS.indexOf(other.kind)
  );

/** The controls of an effect, row by row; without those of its bands. */
export function parameterRows(type: EffectType): ParameterRow[] {
  const all = describeEffect(type).parameters.filter(({ part }) => !part);
  const rowsBy = (rules: readonly Rule[]) =>
    rules
      .map(({ keys, ...row }) => ({
        ...row,
        parameters: inOrder(all.filter(({ key }) => keys.test(key))),
      }))
      // One alone needs no title.
      .filter(({ parameters }) => parameters.length > 1);
  const first = rowsBy(FIRST);
  const last = rowsBy(AFTER_THE_REST);
  const placed = new Set(
    [...first, ...last].flatMap(({ parameters }) => parameters)
  );
  const rest = inOrder(all.filter((parameter) => !placed.has(parameter)));
  return [...first, { parameters: rest }, ...last].filter(
    ({ parameters }) => parameters.length > 0
  );
}

export type ParameterBand = {
  /** `highPass`: the start of its controls' keys. */
  part: string;
  name: string;
  parameters: readonly EffectParameter[];
};

/** `highPass` as `High Pass`. */
const bandName = (part: string): string =>
  part
    .replaceAll(/(?=[A-Z])/gu, " ")
    .replace(/^./u, (first) => first.toUpperCase());

/** The bands of an equalizer: parts of an effect that have the same few controls each. */
export function parameterBands(type: EffectType): ParameterBand[] {
  const { parameters } = describeEffect(type);
  const parts = new Set(parameters.flatMap(({ part }) => part ?? []));
  return [...parts].map((part) => ({
    name: bandName(part),
    parameters: parameters.filter((parameter) => parameter.part === part),
    part,
  }));
}

const WRAPPER_LABELS: Record<string, string> = {
  dryWet: "Mix",
  inputGain: "In",
  outputGain: "Out",
};

/** What a small knob has room for: not the title over it again, and `Attack` for `Attack Time`. */
export const shortName = ({ key, name }: EffectParameter, title = ""): string =>
  WRAPPER_LABELS[key] ??
  (name
    .split(" ")
    .filter((word) => word !== title && word !== "Time")
    .join(" ") ||
    name);

/** Whether its arc fills from the middle: a pan's, a gain that goes both ways. */
export const isTwoSided = (parameter: EffectParameter): boolean =>
  parameter.kind === "number" && parameter.min < 0 && parameter.max > 0;

export type BodyControl = { label: string; parameter: EffectParameter };

/**
 * The few controls that a node's body shows: the first row, the level of
 * each band, or for a split, which has neither, its mix.
 */
export function bodyControls(type: EffectType, max: number): BodyControl[] {
  const levels = parameterBands(type).flatMap(({ name, parameters }) =>
    parameters
      .filter(({ key }) => key.endsWith(".gain"))
      .map((parameter) => ({ label: name, parameter }))
  );
  const [row] = parameterRows(type);
  const shown =
    levels.length > 0
      ? levels
      : (row?.parameters ?? WRAPPER_PARAMETERS).map((parameter) => ({
          label: shortName(parameter, row?.title),
          parameter,
        }));
  return shown.slice(0, max);
}
