/**
 * What Radio saved until December 2026: openDAW's effects under names of
 * kit's own, some with other values and starts. It is still saved that way:
 * a tab with an older release, or a step back to one, would empty every rack
 * whose names it doesn't know. From February 2027 on, `withOldNames` and what
 * only it needs can go. Nothing past here knows these names.
 */

import { describeEffect } from "@avoid.quest/media/opendaw";
import type { OpenDawEffectType } from "@avoid.quest/media/opendaw";

export type Stored = Record<string, unknown>;

export function isStored(value: unknown): value is Stored {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** openDAW's own order: a time is saved as its place in it. */
export const DELAY_FRACTIONS = [
  "Off",
  "1/128",
  "1/96",
  "1/64",
  "1/48",
  "1/32",
  "1/24",
  "3/64",
  "1/16",
  "1/12",
  "3/32",
  "1/8",
  "1/6",
  "3/16",
  "1/4",
  "5/16",
  "1/3",
  "3/8",
  "7/16",
  "1/2",
  "1/1",
] as const;
export const TIDAL_FRACTIONS = [
  "1/1",
  "1/2",
  "1/3",
  "1/4",
  "3/16",
  "1/6",
  "1/8",
  "3/32",
  "1/12",
  "1/16",
  "3/64",
  "1/24",
  "1/32",
  "1/48",
  "1/64",
  "1/96",
  "1/128",
] as const;
export const AUTOTUNE_KEYS = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;
export const AUTOTUNE_SCALES = [
  "chromatic",
  "major",
  "minor",
  "majorPentatonic",
  "minorPentatonic",
  "blues",
  "dorian",
  "mixolydian",
] as const;

/** Where `value` stands in `names`; `otherwise` for one that isn't there. */
const placeIn = (
  names: readonly string[],
  value: unknown,
  otherwise: string
): number =>
  names.indexOf(
    typeof value === "string" && names.includes(value) ? value : otherwise
  );

/** Some switches were saved as 0 and 1. */
const isOn = (value: unknown): unknown =>
  typeof value === "number" ? value !== 0 : value;

/** A choice among numbers was saved as text at times. */
const number = (value: unknown, otherwise: number): number => {
  const read =
    typeof value === "string" && value !== "" ? Number(value) : value;
  return typeof read === "number" && Number.isFinite(read) ? read : otherwise;
};

/** A level no higher than its slider went, or a damaged one could come out at any loudness. */
const level = (value: unknown): number => Math.min(40, number(value, 0));

/** The first that was saved. */
const either = (...values: unknown[]): unknown =>
  values.find((value) => value !== undefined);

/** At 120 beats a minute, whose length comes nearest to `hertz`. */
function nearestFraction(hertz: number): string {
  const seconds = 1 / Math.max(0.001, hertz);
  const lengthOf = (fraction: string): number => {
    const [part = 1, of = 4] = fraction.split("/").map(Number);
    return 2 * (part / of);
  };
  const away = (fraction: string) => Math.abs(lengthOf(fraction) - seconds);
  let best = "1/4";
  for (const fraction of TIDAL_FRACTIONS) {
    if (away(fraction) < away(best)) {
      best = fraction;
    }
  }
  return best;
}

/** Before a delay had a length in notes and one in milliseconds, it had one or the other. */
function delayLength(old: Stored): { millis: unknown; musical: unknown } {
  const isSynced = old.tempoSync === true;
  return {
    millis: either(
      old.delayMillis,
      isSynced ? 0 : Math.max(0, number(old.delayTime, 0.3)) * 1000
    ),
    musical: either(
      old.delayMusical,
      isSynced && typeof old.tempoDivision === "string"
        ? old.tempoDivision
        : "Off"
    ),
  };
}

const BANDS = [
  ["highPass", { Frequency: 20 }],
  ["lowShelf", { Frequency: 80, Gain: 0 }],
  ["lowBell", { Frequency: 200, Gain: 0 }],
  ["midBell", { Frequency: 1000, Gain: 0 }],
  ["highBell", { Frequency: 5000, Gain: 0 }],
  ["highShelf", { Frequency: 10_000, Gain: 0 }],
  ["lowPass", { Frequency: 20_000 }],
] as const;

/** Every band was on, and did nothing until it was turned. */
const readBands = (old: Stored): Stored =>
  Object.fromEntries(
    BANDS.flatMap(([band, starts]) => {
      const isShelf = band.endsWith("Shelf");
      const isPass = band.endsWith("Pass");
      return Object.entries<unknown>({
        [`${band}.enabled`]: isOn(old[`${band}Enabled`] ?? true),
        ...Object.fromEntries(
          Object.entries(starts).map(([field, start]) => [
            `${band}.${field.toLowerCase()}`,
            old[`${band}${field}`] ?? start,
          ])
        ),
        ...(isShelf ? {} : { [`${band}.q`]: old[`${band}Q`] ?? Math.SQRT1_2 }),
        // It counted filters; openDAW counts from none beside the first.
        ...(isPass
          ? {
              [`${band}.order`]: Math.min(
                3,
                Math.max(0, number(old[`${band}Order`], 1) - 1)
              ),
            }
          : {}),
      });
    })
  );

/** Its own fields as openDAW has them, from what was saved. A field that is missing starts as it did then. */
type Read = (old: Stored) => Stored;

const EFFECTS: Record<string, readonly [type: OpenDawEffectType, read: Read]> =
  {
    autotune: [
      "Autotune",
      ({
        amount = 1,
        key,
        retuneAmount = 0.5,
        scale,
        shift = 0,
        smooth = 0.6,
      }) => ({
        amount,
        key: placeIn(AUTOTUNE_KEYS, key, "C"),
        retune: retuneAmount,
        scale: placeIn(AUTOTUNE_SCALES, scale, "chromatic"),
        shift,
        smooth,
      }),
    ],
    cheapReverb: [
      "Reverb",
      ({
        damp = 0.5,
        decay = 0.5,
        dry = -72,
        filter = 0,
        preDelay = 0.001,
        wet = 0,
      }) => ({ damp, decay, dry, filter, preDelay, wet }),
    ],
    compressor: [
      "Compressor",
      ({
        attack = 2,
        inputgain = 0,
        knee = 6,
        lookahead = false,
        makeup = 0,
        mix = 1,
        ratio = 4,
        release = 140,
        threshold = -10,
        ...old
      }) => ({
        attack,
        autoattack: isOn(either(old.autoattack, old.autoAttack, false)),
        automakeup: isOn(either(old.automakeup, old.autoMakeup, true)),
        autorelease: isOn(either(old.autorelease, old.autoRelease, false)),
        inputgain,
        knee,
        lookahead: isOn(lookahead),
        makeup,
        mix,
        ratio,
        release,
        threshold,
      }),
    ],
    crusher: [
      "Crusher",
      ({ autoGain, bitDepth = 8, boost = 0, crush = 0.5, outputGain = 1 }) => ({
        bits: bitDepth,
        boost,
        crush,
        // openDAW takes half of the boost back. Without "Auto Gain" that was given back behind it.
        ...(isOn(autoGain) === false && {
          outputGain: number(outputGain, 1) * 10 ** (level(boost) / 40),
        }),
      }),
    ],
    delay: [
      "Delay",
      ({
        dry = -72,
        feedback = 0.5,
        filter = 0,
        lfoDepth = 0,
        preMillisTimeLeft = 0,
        preMillisTimeRight = 0,
        wet = 0,
        ...old
      }) => {
        const { millis, musical } = delayLength(old);
        return {
          cross: either(old.cross, old.crossFeedback, 0),
          delayMillis: millis,
          delayMusical: placeIn(DELAY_FRACTIONS, musical, "1/4"),
          dry,
          feedback,
          filter,
          lfoDepth,
          lfoSpeed: either(old.lfoSpeed, 0.1),
          preMillisTimeLeft,
          preMillisTimeRight,
          preSyncTimeLeft: placeIn(
            DELAY_FRACTIONS,
            old.preSyncTimeLeft,
            "1/16"
          ),
          preSyncTimeRight: placeIn(
            DELAY_FRACTIONS,
            old.preSyncTimeRight,
            "Off"
          ),
          wet,
        };
      },
    ],
    fold: [
      "Fold",
      ({ amount = 0, autoGain, oversample, volume = 0 }) => ({
        drive: amount,
        overSampling: Math.max(0, [2, 4, 8].indexOf(number(oversample, 2))),
        // "Auto Gain" was Radio's own: half of the drive, taken off the volume.
        volume:
          isOn(autoGain) === false
            ? level(volume)
            : level(volume) - Math.max(0, level(amount)) / 2,
      }),
    ],
    frequencySplit: [
      "FrequencySplit",
      ({ crossoverFrequencies = [200, 1000, 5000] }) => ({
        crossoverFrequencies,
      }),
    ],
    fxComposite: ["AudioEffectComposite", () => ({})],
    gate: [
      "Gate",
      ({
        attack = 1,
        floor = -72,
        hold = 50,
        inverse = false,
        release = 100,
        return: back = 0,
        threshold = -6,
      }) => ({
        attack,
        floor,
        hold,
        inverse: isOn(inverse),
        release,
        return: back,
        threshold,
      }),
    ],
    maximizer: [
      "Maximizer",
      ({ lookaheadEnabled = true, threshold = -6 }) => ({
        lookahead: isOn(lookaheadEnabled),
        threshold,
      }),
    ],
    neuralAmp: [
      "NeuralAmp",
      ({
        input = 0,
        mix = 1,
        modelData = null,
        modelId = null,
        modelName = null,
        mono = true,
        output = 0,
      }) => ({
        "device.inputGain": input,
        "device.outputGain": output,
        mix,
        modelData,
        modelId,
        modelName,
        mono: isOn(mono),
      }),
    ],
    pitchShifter: [
      "PitchShifter",
      // Until 24 December 2026 its knob was the factor, and the rest was kept.
      ({ pitchFactor, semitones = 0 }) => {
        const turned = 12 * Math.log2(number(pitchFactor, 1));
        const isOlder =
          pitchFactor !== undefined &&
          Math.abs(turned - number(semitones, 0)) > 0.005;
        return {
          semitones: isOlder ? Math.round(turned * 100) / 100 : semitones,
        };
      },
    ],
    plateReverb: [
      "DattorroReverb",
      ({
        bandwidth = 0.9999,
        damping = 0.005,
        decay = 0.5,
        decayDiffusion1 = 0.7,
        decayDiffusion2 = 0.5,
        dry = -72,
        excursionDepth = 0.7,
        excursionRate = 0.5,
        inputDiffusion1 = 0.75,
        inputDiffusion2 = 0.625,
        preDelay,
        preDelayMillis,
        wet = 0,
      }) => ({
        bandwidth,
        damping,
        decay,
        decayDiffusion1,
        decayDiffusion2,
        dry,
        excursionDepth,
        excursionRate,
        inputDiffusion1,
        inputDiffusion2,
        // It counted samples once, at 48 kHz.
        preDelay: either(preDelayMillis, number(preDelay, 0) / 48),
        wet,
      }),
    ],
    revamp: ["Revamp", readBands],
    stereoSplit: ["StereoComposite", () => ({})],
    stereoTool: [
      "StereoTool",
      ({
        invertL = false,
        invertR = false,
        panLaw,
        panning = 0,
        stereo = 0,
        swap = false,
        volume = 0,
      }) => ({
        invertL: isOn(invertL),
        invertR: isOn(invertR),
        panning,
        panningMixing: panLaw === "linear" ? 0 : 1,
        stereo,
        swap: isOn(swap),
        volume,
      }),
    ],
    tidal: [
      "Tidal",
      ({
        channelOffset = 0,
        depth = 0.75,
        offset = 0,
        rate = 2,
        rateDivision,
        slope = -0.25,
        symmetry = 0.5,
      }) => ({
        channelOffset,
        depth,
        offset,
        rate: placeIn(
          TIDAL_FRACTIONS,
          rateDivision ?? nearestFraction(number(rate, 2)),
          "1/4"
        ),
        slope,
        symmetry,
      }),
    ],
    vocoder: [
      "Vocoder",
      ({
        bandCount = 16,
        carrierMaxFreq = 12_000,
        carrierMinFreq = 100,
        envAttack = 5,
        envRelease = 30,
        gain = 0,
        mix = 1,
        modulatorMaxFreq = 12_000,
        modulatorMinFreq = 100,
        modulatorSource = "noise-pink",
        qEnd = 2,
        qStart = 20,
        sidechain,
      }) => ({
        bandCount: number(bandCount, 16),
        carrierMaxFreq,
        carrierMinFreq,
        envAttack,
        envRelease,
        gain,
        mix,
        modulatorMaxFreq,
        modulatorMinFreq,
        modulatorSource,
        qEnd,
        qStart,
        // It kept a key that it didn't listen to. openDAW's always does.
        sidechain: modulatorSource === "external" ? sidechain : undefined,
      }),
    ],
    waveshaper: [
      "Waveshaper",
      ({
        deviceInputGain = 0,
        deviceOutputGain = 0,
        equation = "hardclip",
        mix = 1,
      }) => ({
        "device.inputGain": deviceInputGain,
        "device.outputGain": deviceOutputGain,
        equation,
        mix,
      }),
    ],
    werkstatt: [
      "Werkstatt",
      ({ code, parameters = {} }) => ({
        ...(code === undefined ? {} : { code }),
        parameters,
      }),
    ],
  };

const isOldType = (type: unknown): type is string =>
  typeof type === "string" && Object.hasOwn(EFFECTS, type);

const SHARED = [
  "id",
  "enabled",
  "order",
  "dryWet",
  "inputGain",
  "outputGain",
  "signalGain",
  "keepWrapper",
  "sidechain",
  "chains",
];

/** What every effect has, by the same names then and now. */
export const sharedOf = (stored: Stored): Stored =>
  Object.fromEntries(
    SHARED.filter((key) => stored[key] !== undefined).map((key) => [
      key,
      stored[key],
    ])
  );

/** One stored effect with openDAW's names. What is in its branches is the caller's. */
export function withNewNames(stored: Stored): Stored {
  if (isStored(stored.openDaw)) {
    const { id, openDaw, order } = stored;
    return { ...openDaw, id, order };
  }
  const [type, read] = (isOldType(stored.type) && EFFECTS[stored.type]) || [];
  if (!(type && read)) {
    return stored;
  }
  const fields = read(
    Object.fromEntries(
      Object.entries(stored).filter(([, value]) => value !== null)
    )
  );
  return {
    // A Free Reverb began at a third of its sound, any other at all of it.
    ...(type === "Reverb" ? { dryWet: 0.35 } : {}),
    ...sharedOf(stored),
    ...fields,
    // Kit had no knob for these.
    ...Object.fromEntries(
      describeEffect(type)
        .parameters.filter(({ key }) => !(key in fields) && key in stored)
        .map(({ key }) => [key, stored[key]])
    ),
    type,
  };
}

const LEVEL = [-40, 40] as const;
const DRY_WET = { dry: [-72, 12], wet: [-72, 12] } as const;

/** How far knobs went that end elsewhere in openDAW. It plays any value as it is. */
export const WENT_TO: Partial<
  Record<OpenDawEffectType, Record<string, readonly [number, number]>>
> = {
  // Without "Auto Gain", half of its boost is in the trim, which went to 4.
  Crusher: { boost: LEVEL, outputGain: [0, 40] },
  DattorroReverb: {
    ...DRY_WET,
    decayDiffusion1: [0, 1 - 1e-6],
    decayDiffusion2: [0, 1 - 1e-6],
    excursionDepth: [0, 2],
    excursionRate: [0, 2],
  },
  Delay: DRY_WET,
  // Half of the drive can be off its volume.
  Fold: { drive: LEVEL, volume: [-60, 40] },
  Reverb: DRY_WET,
  Revamp: Object.fromEntries(
    BANDS.flatMap<readonly [string, readonly [number, number]]>(
      ([band, starts]) => [
        ...("Gain" in starts ? [[`${band}.gain`, LEVEL] as const] : []),
        [`${band}.q`, [0.1, 30]],
      ]
    )
  ),
  StereoTool: { volume: LEVEL },
};

/** What knobs were called, by effect and by openDAW's name for them. */
const KNOBS: Record<string, Record<string, string>> = {
  Autotune: { retune: "retuneAmount" },
  Crusher: { bits: "bitDepth" },
  DattorroReverb: { preDelay: "preDelayMillis" },
  Fold: { drive: "amount" },
  NeuralAmp: { "device.inputGain": "input", "device.outputGain": "output" },
  Revamp: Object.fromEntries(
    BANDS.flatMap(([band]) =>
      ["Frequency", "Gain", "Q"].map((field) => [
        `${band}.${field.toLowerCase()}`,
        `${band}${field}`,
      ])
    )
  ),
  Waveshaper: {
    "device.inputGain": "deviceInputGain",
    "device.outputGain": "deviceOutputGain",
  },
};

/** What a knob was called, for the MIDI mappings saved on it; undefined when that hasn't changed. */
export const oldKnob = (type: string, knob: string): string | undefined =>
  KNOBS[type]?.[knob];

/** openDAW's name for a knob, for the cables saved on it. */
export const newKnob = (type: unknown, knob: unknown): unknown =>
  Object.entries(KNOBS[String(type)] ?? {}).find(
    ([, old]) => old === knob
  )?.[0] ?? knob;

/** Fold's volume with what "Auto Gain" took off for its drive. */
const withAutoGain = ({ drive, volume }: Stored): number =>
  number(volume, 0) + Math.max(0, number(drive, 0)) / 2;

/** The other way round from `EFFECTS`, where that is more than a name. A field that is undefined isn't saved. */
const WRITES: Partial<Record<OpenDawEffectType, Read>> = {
  Autotune: ({ key, scale }) => ({
    key: AUTOTUNE_KEYS[Number(key)],
    scale: AUTOTUNE_SCALES[Number(scale)],
  }),
  // Beyond the slider's 4 is what a boost without "Auto Gain" gave back.
  Crusher: ({ boost, outputGain }) =>
    number(outputGain, 1) > 4
      ? {
          autoGain: false,
          outputGain: number(outputGain, 1) / 10 ** (number(boost, 0) / 40),
        }
      : { autoGain: true },
  Delay: ({ delayMusical, preSyncTimeLeft, preSyncTimeRight }) => ({
    delayMusical: DELAY_FRACTIONS[Number(delayMusical)],
    preSyncTimeLeft: DELAY_FRACTIONS[Number(preSyncTimeLeft)],
    preSyncTimeRight: DELAY_FRACTIONS[Number(preSyncTimeRight)],
  }),
  // Below the slider's -40 is what "Auto Gain" took off.
  Fold: ({ drive, overSampling, volume }) => ({
    overSampling: undefined,
    oversample: 2 ** (number(overSampling, 0) + 1),
    ...(number(volume, 0) < -40
      ? { autoGain: true, volume: withAutoGain({ drive, volume }) }
      : { autoGain: false }),
  }),
  Maximizer: ({ lookahead }) => ({
    lookahead: undefined,
    lookaheadEnabled: lookahead,
  }),
  PitchShifter: ({ semitones }) => ({
    pitchFactor: 2 ** (number(semitones, 0) / 12),
  }),
  Revamp: (now) => ({
    highPassOrder: number(now["highPass.order"], 0) + 1,
    lowPassOrder: number(now["lowPass.order"], 0) + 1,
  }),
  StereoTool: ({ panningMixing }) => ({
    panLaw: panningMixing === 0 ? "linear" : "equalPower",
    panningMixing: undefined,
  }),
  Tidal: ({ rate }) => ({
    rate: undefined,
    rateDivision: TIDAL_FRACTIONS[Number(rate)],
  }),
  Vocoder: ({ modulatorSource, sidechain }) => ({
    modulatorSource: sidechain ? "external" : modulatorSource,
  }),
};

const effectsIn = (chain: unknown): Stored[] =>
  isStored(chain) && Array.isArray(chain.effects)
    ? chain.effects.filter(isStored)
    : [];
const chainsOf = ({ chains }: Stored): unknown[] =>
  Array.isArray(chains) ? chains : [];

const oldType = (type: unknown): string | undefined =>
  Object.keys(EFFECTS).find((old) => EFFECTS[old]?.[0] === type);

/** Whether releases before openDAW's names have this effect and all in it, and take its values in a patch. */
export const olderReleasesTake = (now: Stored): boolean =>
  oldType(now.type) !== undefined &&
  Object.entries(WENT_TO)
    .filter(([type]) => type === now.type)
    .flatMap(([, ranges]) => Object.entries(ranges))
    .every(([key, [from, to]]) => {
      const value = number(now[key], from);
      return value >= from && value <= to;
    }) &&
  (now.type !== "Fold" || withAutoGain(now) >= -40) &&
  chainsOf(now).flatMap(effectsIn).every(olderReleasesTake);

/**
 * An effect as releases before openDAW's names read and save it. One that they
 * don't have is an effect that is off, with all of it in `openDaw`: they keep
 * what they don't know, and `withNewNames` takes it out again. Not in `newer`:
 * the last release unpacks that itself, and drops an effect it doesn't know.
 */
export function withOldNames(now: Stored): Stored {
  const type = oldType(now.type);
  if (type === undefined) {
    const { id, order, ...openDaw } = now;
    return {
      dryWet: 1,
      enabled: false,
      id,
      inputGain: 1,
      openDaw,
      order,
      outputGain: 1,
      type: "waveshaper",
    };
  }
  const name = String(now.type);
  return {
    ...Object.fromEntries(
      Object.entries(now).map(([key, value]) => [
        oldKnob(name, key) ??
          key.replace(/\.(?<first>\w)/u, (_, first: string) =>
            first.toUpperCase()
          ),
        value,
      ])
    ),
    ...Object.entries(WRITES).find(([each]) => each === name)?.[1](now),
    ...(Array.isArray(now.chains) && {
      chains: now.chains.map((chain: unknown) =>
        isStored(chain)
          ? { ...chain, effects: effectsIn(chain).map(withOldNames) }
          : chain
      ),
    }),
    type,
  };
}
