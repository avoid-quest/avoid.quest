import { describe, expect, test } from "bun:test";

import {
  describeEffect,
  effect,
  knobsOf,
  OPENDAW_EFFECTS,
} from "@avoid.quest/media/opendaw";
import type { EffectParameter } from "@avoid.quest/media/opendaw";
import { z } from "zod";

import { readNewerSource } from "@/lib/collections/stored-sources";
import { recordOf } from "@/lib/test-values";

import {
  effectConfigSchema,
  nodeEffectConfigSchema,
} from "./effect-config-schema";
// Each as Radio of December 2026 saved it: with nothing of its own, and with every knob turned.
import saved from "./old-effects.fixture.json";
import {
  AUTOTUNE_SCALES,
  DELAY_FRACTIONS,
  newKnob,
  oldKnob,
  olderReleasesTake,
  TIDAL_FRACTIONS,
  withNewNames,
  withOldNames,
} from "./old-names";

const shared = {
  dryWet: 0.4,
  enabled: true,
  id: "fx",
  inputGain: 2,
  order: 3,
  outputGain: 1,
};
const rounded = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_, each: unknown) =>
      typeof each === "number" ? Number(each.toPrecision(6)) : each
    )
  );

describe("an effect under the name that kit had for it", () => {
  test("reads as openDAW has it, and Node takes it too", () => {
    for (const { after, before } of saved) {
      const stored = { ...shared, ...before };
      const read = effectConfigSchema.parse(stored);
      expect(rounded(read)).toEqual(rounded({ ...shared, ...after }));
      expect(nodeEffectConfigSchema.parse(stored)).toEqual(read);
      // It is saved under its new one, and read as it is from then on.
      expect(withNewNames({ ...read })).toEqual({ ...read });
      expect(effectConfigSchema.parse(read)).toEqual(read);
    }
  });

  test("its Mix is all of the sound when it was never saved, and a third of it for a Free Reverb", () => {
    expect(withNewNames({ type: "cheapReverb" }).dryWet).toBe(0.35);
    expect(withNewNames({ dryWet: 1, type: "cheapReverb" }).dryWet).toBe(1);
    expect(withNewNames({ type: "delay" })).not.toHaveProperty("dryWet");
  });

  test("a choice or a slope saved as text counts as its number", () => {
    const read = (stored: object) =>
      effectConfigSchema.parse({ ...shared, ...stored });
    expect(read({ bandCount: "12", type: "vocoder" })).toMatchObject({
      bandCount: 12,
    });
    expect(read({ highPassOrder: "3", type: "revamp" })).toMatchObject({
      "highPass.order": 2,
    });
  });
});

describe("what was saved damaged, or by one of two releases", () => {
  const read = (stored: object) =>
    effectConfigSchema.parse({ ...shared, ...stored });

  test("is never louder than its knobs could make it", () => {
    const loudest = { autoGain: false, type: "crusher" };
    expect(read({ ...loudest, boost: 4000 })).toEqual(
      read({ ...loudest, boost: 40 })
    );
    expect(read({ amount: 0, type: "fold", volume: 4000 })).toMatchObject({
      volume: 40,
    });
    expect(read({ amount: 40, type: "fold", volume: 4000 })).toMatchObject({
      volume: 20,
    });
  });

  test("starts as it did then where a number is gone, as JSON has none for NaN", () => {
    expect(read({ crush: null, type: "crusher" })).toEqual(
      read({ type: "crusher" })
    );
    expect(read({ midBellGain: null, type: "revamp" })).toMatchObject({
      "midBell.gain": 0,
    });
  });

  test("keeps a Vocoder's key only where it was heard", () => {
    const keyed = { sidechain: { channelId: "deck-b" }, type: "vocoder" };
    expect(
      read({ ...keyed, modulatorSource: "noise-pink" }).sidechain
    ).toBeUndefined();
    expect(read({ ...keyed, modulatorSource: "external" })).toMatchObject({
      sidechain: { channelId: "deck-b" },
    });
    // Here it is always heard, and there only so.
    expect(
      withOldNames({ ...effect("Vocoder", "v"), sidechain: keyed.sidechain })
    ).toMatchObject({ ...keyed, modulatorSource: "external" });
  });

  test("a pitch follows whichever release turned it last", () => {
    const old = withOldNames({
      ...effect("PitchShifter", "p"),
      semitones: 3.337,
    });
    expect(old.pitchFactor).toBeCloseTo(1.2126, 4);
    expect(withNewNames(old).semitones).toBe(3.337);
    // Until 24 December, Radio only knew the factor.
    expect(withNewNames({ ...old, pitchFactor: 2 }).semitones).toBe(12);
  });
});

describe("a knob that had another name", () => {
  const renamed = OPENDAW_EFFECTS.flatMap(({ type }) =>
    knobsOf(type).flatMap(({ key }) => {
      const old = oldKnob(type, key);
      return old === undefined ? [] : [[type, key, old] as const];
    })
  );

  test("is found again from it", () => {
    expect(renamed.length).toBeGreaterThan(20);
    for (const [type, key, old] of renamed) {
      expect(newKnob(type, old)).toBe(key);
      const full = saved.findLast(({ after }) => after.type === type);
      expect([type, Object.keys(full?.before ?? {})]).toEqual([
        type,
        expect.arrayContaining([old]),
      ]);
    }
  });

  test("and every other keeps its own", () => {
    expect(oldKnob("Delay", "feedback")).toBeUndefined();
    expect(newKnob("Delay", "feedback")).toBe("feedback");
    expect(newKnob("Shimmer", "glow")).toBe("glow");
  });
});

describe("an effect saved for releases before openDAW's names", () => {
  const written = (config: object) =>
    recordOf(JSON.stringify(withOldNames({ ...config })));

  test("is what they saved themselves", () => {
    for (const { before } of saved) {
      const stored: Record<string, unknown> = { ...shared, ...before };
      const old = written(effectConfigSchema.parse(stored));
      expect(old.type).toBe(before.type);
      // "Auto Gain" is said the other way at times, and sounds the same.
      const others = Object.keys(stored).filter(
        (key) =>
          key in old && !["autoGain", "outputGain", "volume"].includes(key)
      );
      expect(others.length).toBeGreaterThan(Object.keys(shared).length - 1);
      for (const key of others) {
        // A number that was saved as text is the same one.
        expect(
          `${before.type} ${key} ${JSON.stringify(rounded(old[key]))}`
        ).toBe(
          `${before.type} ${key} ${JSON.stringify(rounded(stored[key])).replace(/^"(?<digits>\d+)"$/u, "$<digits>")}`
        );
      }
    }
  });

  test.each(["min", "max", "rest"] as const)(
    "comes back as it was, with every knob at its %s",
    (end) => {
      const settingOf = (parameter: EffectParameter) => {
        if (parameter.kind === "number") {
          return parameter[end];
        }
        return parameter.kind === "switch"
          ? end === "max"
          : parameter.options.at(end === "max" ? -1 : 0)?.value;
      };
      for (const { parameters, type } of OPENDAW_EFFECTS) {
        const config = {
          ...effect(type, "fx"),
          ...shared,
          ...Object.fromEntries(
            parameters.map((parameter) => [parameter.key, settingOf(parameter)])
          ),
        };
        const old = written(config);
        expect(rounded(withNewNames(old))).toEqual(rounded(config));
      }
    }
  );

  test("keeps what a trim or a volume beyond their sliders holds", () => {
    const loud = { ...effect("Crusher", "c"), boost: 24, outputGain: 5 };
    expect(written(loud)).toMatchObject({ autoGain: false, boost: 24 });
    expect(z.number().parse(written(loud).outputGain)).toBeLessThan(4);
    expect(rounded(withNewNames(written(loud)))).toEqual(rounded(loud));
    const quiet = { ...effect("Fold", "f"), drive: 30, volume: -50 };
    expect(written(quiet)).toMatchObject({ autoGain: true, volume: -35 });
    expect(withNewNames(written(quiet))).toEqual({ ...quiet });
    const low = { ...quiet, drive: -30 };
    expect(withNewNames(written(low))).toEqual(low);
    // Its drive was turned back since, and their slider ends at -40.
    expect(olderReleasesTake(quiet)).toBe(true);
    expect(olderReleasesTake(low)).toBe(false);
  });

  test("is one that is off where they have none, with all of it inside", () => {
    const corrode = { ...effect("Corrode", "c", { amount: 70 }), order: 2 };
    expect(olderReleasesTake(corrode)).toBe(false);
    const old = written(corrode);
    expect(old).toMatchObject({
      enabled: false,
      id: "c",
      order: 2,
      type: "waveshaper",
    });
    expect(withNewNames(old)).toEqual(corrode);
    // The last release unpacks what it reads with this, and mustn't meet a name that it lacks.
    expect(JSON.parse(JSON.stringify(old), readNewerSource)).toEqual(old);
  });

  test("isn't one that they refuse", () => {
    const quiet = { ...effect("StereoTool", "s"), volume: -60 };
    expect(olderReleasesTake(quiet)).toBe(false);
    expect(olderReleasesTake({ ...quiet, volume: -40 })).toBe(true);
    const chains = [{ effects: [quiet] }];
    expect(
      olderReleasesTake({ ...effect("AudioEffectComposite", "x"), chains })
    ).toBe(false);
  });

  test("has openDAW's own names for its choices", () => {
    const namesOf = (type: string, key: string) =>
      describeEffect(type)?.parameters.flatMap((parameter) =>
        parameter.key === key && parameter.kind === "choice"
          ? parameter.options.map(({ name }) => name)
          : []
      );
    expect(namesOf("Delay", "delayMusical")).toEqual([...DELAY_FRACTIONS]);
    expect(namesOf("Tidal", "rate")).toEqual([...TIDAL_FRACTIONS]);
    expect(namesOf("Autotune", "scale")).toHaveLength(AUTOTUNE_SCALES.length);
  });
});
