import { describe, expect, test } from "bun:test";

import {
  describeEffect,
  isContainerType,
  OPENDAW_EFFECTS,
} from "@avoid.quest/media/opendaw";

import {
  bodyControls,
  parameterBands,
  parameterRows,
  shortName,
} from "./parameter-rows";

const drawn = OPENDAW_EFFECTS.map(({ type }) => type).filter(
  (type) => !isContainerType(type)
);

describe("what the panel of an effect shows", () => {
  test.each(drawn)(
    "every setting of %s once, with no name twice in a row",
    (type) => {
      const rows = [...parameterRows(type), ...parameterBands(type)];
      const shown = rows.flatMap(({ parameters }) => parameters);
      expect(new Set(shown).size).toBe(shown.length);
      expect(shown).toHaveLength(describeEffect(type).parameters.length);
      for (const { parameters, title } of parameterRows(type)) {
        const names = parameters.map((parameter) =>
          shortName(parameter, title)
        );
        expect(new Set(names).size).toBe(names.length);
        expect(names).not.toContain("");
      }
    }
  );

  test("its first row is its own, never one that is folded away", () => {
    for (const type of drawn) {
      expect(parameterRows(type)[0]?.isFolded).toBeUndefined();
    }
  });

  test("puts together what openDAW names alike", () => {
    const [time, rest, ...others] = parameterRows("Delay");
    expect(time).toMatchObject({
      parameters: [{ key: "delayMusical" }, { key: "delayMillis" }],
      title: "Time",
    });
    expect(rest?.title).toBeUndefined();
    expect(others.map(({ isFolded, title }) => [title, isFolded])).toEqual([
      ["Modulation", undefined],
      ["Pre-delay", true],
      ["Levels", true],
    ]);
    const names = parameterRows("Compressor").map(({ parameters, title }) => [
      title,
      ...parameters.map((parameter) => shortName(parameter, title)),
    ]);
    // openDAW calls them Attack Time, Makeup Gain and Auto Attack.
    expect(names).toEqual([
      [undefined, "Threshold", "Ratio", "Knee"],
      ["Envelope", "Attack", "Release"],
      ["Gain", "Input", "Makeup", "Dry/Wet"],
      ["Auto", "Lookahead", "Makeup", "Attack", "Release"],
    ]);
  });

  test("an equalizer has a column for each band", () => {
    expect(parameterRows("Revamp")).toEqual([]);
    expect(parameterBands("Revamp").map(({ name }) => name)).toEqual([
      "High Pass",
      "Low Shelf",
      "Low Bell",
      "Mid Bell",
      "High Bell",
      "High Shelf",
      "Low Pass",
    ]);
    expect(parameterBands("Delay")).toEqual([]);
  });
});

test("a node's body shows the first few, the bands' gains, or the mix of what has neither", () => {
  const labels = (...of: Parameters<typeof bodyControls>) =>
    bodyControls(...of).map(({ label }) => label);
  expect(labels("Compressor", 4)).toEqual(["Threshold", "Ratio", "Knee"]);
  expect(labels("Reverb", 2)).toEqual(["Room-Size", "Pre-Delay"]);
  expect(labels("Revamp", 4)).toEqual([
    "Low Shelf",
    "Low Bell",
    "Mid Bell",
    "High Bell",
  ]);
  expect(labels("AudioEffectComposite", 4)).toEqual(["Mix", "In", "Out"]);
});

test("of a band, a node's body shows its gain alone, which is what switches it on there", () => {
  const banded = drawn.filter((type) => parameterBands(type).length > 0);
  expect(banded).toContain("Revamp");
  for (const type of banded) {
    for (const { parameter } of bodyControls(type, 99)) {
      expect(parameter.key).toEndWith(".gain");
    }
  }
});
