import { describe, expect, mock, test } from "bun:test";

import type { LocalNamModelMetadata } from "@avoid.quest/media/opendaw";

import { createNamModelLoader, parseNamModel } from "./tone3000-model-params";

describe("parseNamModel", () => {
  test("keeps a valid local NAM JSON model for the official adapter", () => {
    expect(parseNamModel("amp.nam", '{"version":"0.5.2"}')).toEqual({
      modelData: '{"version":"0.5.2"}',
      modelName: "amp.nam",
    });
  });

  test("rejects non-object NAM data", () => {
    expect(() => parseNamModel("amp.nam", "[]")).toThrow(
      "NAM model must contain a JSON object."
    );
  });
});

describe("createNamModelLoader", () => {
  test("keeps only the latest selection and deletes the stale model", async () => {
    const ingesting = Promise.withResolvers<LocalNamModelMetadata>();
    const discard = mock((_modelId: string) => Promise.resolve());
    const loader = createNamModelLoader({
      discard,
      ingest: (modelName) =>
        modelName === "old.nam"
          ? ingesting.promise
          : Promise.resolve({
              modelData: null,
              modelId: `local-nam:${modelName}`,
              modelName,
            }),
    });

    const stale = loader.load({
      name: "old.nam",
      text: () => Promise.resolve("old"),
    });
    await Promise.resolve();
    const current = loader.load({
      name: "new.nam",
      text: () => Promise.resolve("new"),
    });

    expect(await current).toMatchObject({ modelName: "new.nam" });
    ingesting.resolve({
      modelData: null,
      modelId: "local-nam:old.nam",
      modelName: "old.nam",
    });
    expect(await stale).toBeNull();
    expect(discard).toHaveBeenCalledWith("local-nam:old.nam");
  });

  test("deletes an ingested model when the request is invalidated", async () => {
    const ingesting = Promise.withResolvers<LocalNamModelMetadata>();
    const discard = mock((_modelId: string) => Promise.resolve());
    const loader = createNamModelLoader({
      discard,
      ingest: () => ingesting.promise,
    });

    const pending = loader.load({
      name: "removed.nam",
      text: () => Promise.resolve("model"),
    });
    await Promise.resolve();
    loader.invalidate();
    ingesting.resolve({
      modelData: null,
      modelId: "local-nam:removed",
      modelName: "removed.nam",
    });

    expect(await pending).toBeNull();
    expect(discard).toHaveBeenCalledWith("local-nam:removed");
  });

  test("discards a pending model when the effect is reset", async () => {
    const ingesting = Promise.withResolvers<LocalNamModelMetadata>();
    const discard = mock((_modelId: string) => Promise.resolve());
    const loader = createNamModelLoader({
      discard,
      ingest: () => ingesting.promise,
    });
    loader.synchronize("selected");
    const pending = loader.load({
      name: "selected.nam",
      text: () => Promise.resolve("model"),
    });
    await Promise.resolve();

    loader.synchronize("reset");
    ingesting.resolve({
      modelData: null,
      modelId: "local-nam:selected",
      modelName: "selected.nam",
    });

    expect(await pending).toBeNull();
    expect(discard).toHaveBeenCalledWith("local-nam:selected");
  });
});
