import {
  deleteNamModel,
  ingestLocalNamModel,
} from "@avoid.quest/media/opendaw";
import type { LocalNamModelMetadata } from "@avoid.quest/media/opendaw";
/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { Button, Input, Label } from "@avoid.quest/ui";
import { useEffect, useState } from "react";
import type { ChangeEvent } from "react";

import { InlineError } from "@/components/radio/inline-error";
import type { EffectConfig } from "@/lib/audio";

export { parseNamModel } from "@avoid.quest/media/opendaw";

type Tone3000ModelParamsProps = {
  effect: Extract<EffectConfig, { type: "NeuralAmp" }>;
  onUpdate: (config: Partial<EffectConfig>) => void;
};

type NamModelFile = Pick<File, "name" | "text">;
type NamModelLoaderDependencies = {
  discard: (modelId: string) => Promise<void>;
  ingest: (
    modelName: string,
    modelData: string
  ) => Promise<LocalNamModelMetadata>;
};

export function createNamModelLoader({
  discard = deleteNamModel,
  ingest = ingestLocalNamModel,
}: Partial<NamModelLoaderDependencies> = {}) {
  let generation = 0;
  let identity: string | undefined;
  return {
    invalidate: () => {
      generation += 1;
    },
    load: async (file: NamModelFile): Promise<LocalNamModelMetadata | null> => {
      generation += 1;
      const request = generation;
      try {
        const modelData = await file.text();
        if (request !== generation) {
          return null;
        }
        const model = await ingest(file.name, modelData);
        if (request !== generation) {
          await discard(model.modelId);
          return null;
        }
        return model;
      } catch (cause) {
        if (request !== generation) {
          return null;
        }
        throw cause;
      }
    },
    synchronize: (nextIdentity: string) => {
      if (nextIdentity !== identity) {
        identity = nextIdentity;
        generation += 1;
      }
    },
  };
}

export function Tone3000ModelParams({
  effect,
  onUpdate,
}: Tone3000ModelParamsProps) {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // oxlint-disable-next-line react/hook-use-state -- It's made once and never set.
  const [loader] = useState(createNamModelLoader);
  loader.synchronize(JSON.stringify([effect.modelId, effect.modelData]));

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- a file that is still being read, which nobody wants once this is gone
  useEffect(() => () => loader.invalidate(), [loader]);

  async function loadFile(file: File) {
    try {
      const model = await loader.load(file);
      if (!model) {
        return;
      }
      onUpdate({ ...model });
      setError(null);
      setStatus(`Loaded ${model.modelName} locally.`);
    } catch (cause) {
      setStatus(null);
      setError(
        cause instanceof Error ? cause.message : "Couldn't load that NAM model."
      );
    }
  }

  function loadSelectedFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      void loadFile(file);
    }
  }

  function clearModel() {
    loader.invalidate();
    onUpdate({
      modelData: null,
      modelId: null,
      modelName: null,
    } as Partial<EffectConfig>);
  }

  return (
    <div className="space-y-2 rounded-md border p-3">
      <Label htmlFor={`${effect.id}-nam-model`}>Local NAM model</Label>
      <Input
        accept=".nam,application/json"
        id={`${effect.id}-nam-model`}
        onChange={loadSelectedFile}
        type="file"
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground min-w-0 truncate text-xs">
          {effect.modelName ?? "No local model selected"}
        </p>
        {effect.modelId ? (
          <Button onClick={clearModel} size="sm" type="button" variant="ghost">
            Clear
          </Button>
        ) : null}
      </div>
      <p className="text-muted-foreground text-xs">
        Stored in this browser&apos;s model database; sessions keep only its
        identifier and name. No model, credentials, or network request is
        bundled.
      </p>
      {status === null ? null : <p className="text-xs">{status}</p>}
      {error === null ? null : <InlineError>{error}</InlineError>}
    </div>
  );
}
