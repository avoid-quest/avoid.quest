import {
  createLocalNamModelId,
  deleteNamModel,
  getNamModel,
  parseNamModel,
  saveNamModel,
  visitEffectTree,
} from "@avoid.quest/media/opendaw";
import type { NeuralAmpConfig } from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "@/lib/audio/effects/types";
import {
  EFFECT_NODE_TYPES,
  getNodeGraphReadOnlyVersion,
} from "@/lib/node-graph/schema";
import type { NodeGraph } from "@/lib/node-graph/schema";

export type NamModelBackup = Record<string, string>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function graphNamModels(graph: NodeGraph | null): NeuralAmpConfig[] {
  const models: NeuralAmpConfig[] = [];
  const readOnly = getNodeGraphReadOnlyVersion(graph) !== null;
  const nodes: unknown = graph?.nodes;
  if (!Array.isArray(nodes)) {
    return models;
  }
  for (const node of nodes) {
    if (!(
      isRecord(node) &&
      EFFECT_NODE_TYPES.some((type) => type === node.type) &&
      isRecord(node.data) &&
      isRecord(node.data.effect)
    )) {
      continue;
    }
    try {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- the patch can be a newer release's, so no schema here knows it, and what the walk trips over is caught
      const effect = node.data.effect as unknown as EffectConfig;
      visitEffectTree([effect], (each) => {
        if (each.type === "NeuralAmp") {
          models.push(each);
        }
      });
    } catch (error) {
      if (!readOnly) {
        throw error;
      }
    }
  }
  return models;
}

type LocalModel = NeuralAmpConfig & { modelId: string };

function localModels(graph: NodeGraph | null): LocalModel[] {
  return graphNamModels(graph).filter(
    (model): model is LocalModel =>
      typeof model.modelId === "string" &&
      model.modelId.startsWith("local-nam:")
  );
}

export type NamModelExport = {
  models: NamModelBackup | undefined;
  missing: string[] | undefined;
};

async function readLocalModel(model: LocalModel): Promise<string | null> {
  const id = model.modelId;
  const data = model.modelData ?? (await getNamModel(id));
  if (!data) {
    return null;
  }
  try {
    return parseNamModel(model.modelName ?? id, data).modelData;
  } catch {
    return null;
  }
}

export async function exportNamModels(
  graph: NodeGraph | null
): Promise<NamModelExport> {
  const entries = await Promise.all(
    localModels(graph).map(
      async (model) => [model.modelId, await readLocalModel(model)] as const
    )
  );
  const models: NamModelBackup = {};
  const missing = new Set<string>();
  for (const [id, data] of entries) {
    if (data) {
      models[id] = data;
    } else {
      missing.add(id);
    }
  }
  for (const id of Object.keys(models)) {
    missing.delete(id);
  }
  return {
    missing: missing.size > 0 ? [...missing] : undefined,
    models: Object.keys(models).length > 0 ? models : undefined,
  };
}

export function validateMissingNamModels(
  raw: unknown,
  graph: NodeGraph | null
): string[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const referenced = new Set(localModels(graph).map((model) => model.modelId));
  if (!(
    Array.isArray(raw) &&
    raw.every(
      (id): id is string => typeof id === "string" && referenced.has(id)
    )
  )) {
    throw new Error("Invalid missing NAM model list");
  }
  return raw.length > 0 ? [...new Set(raw)] : undefined;
}

export function validateNamModelBackup(
  raw: unknown,
  graph: NodeGraph | null,
  missing: readonly string[] = []
): NamModelBackup | undefined {
  if (raw === undefined && missing.length === 0) {
    return undefined;
  }
  if (
    raw !== undefined &&
    (raw === null || typeof raw !== "object" || Array.isArray(raw))
  ) {
    throw new Error("Invalid NAM model backup");
  }
  const referenced = new Set(localModels(graph).map((model) => model.modelId));
  const models: NamModelBackup = {};
  for (const [id, data] of Object.entries(raw ?? {})) {
    if (
      !id.startsWith("local-nam:") ||
      id.length === "local-nam:".length ||
      !referenced.has(id) ||
      typeof data !== "string"
    ) {
      throw new Error("Invalid NAM model backup entry");
    }
    models[id] = parseNamModel(id, data).modelData;
  }
  const absent = new Set(missing);
  for (const model of localModels(graph)) {
    const id = model.modelId;
    if (!(model.modelData || models[id] || absent.has(id))) {
      throw new Error(`Missing local NAM model: ${model.modelName ?? id}`);
    }
  }
  return raw === undefined ? undefined : models;
}

export function hasLocalNamModels(graph: NodeGraph | null): boolean {
  return localModels(graph).length > 0;
}

export async function prepareImportedNamModels(
  graph: NodeGraph,
  backup: NamModelBackup | undefined,
  missing: readonly string[] = []
): Promise<{ graph: NodeGraph; rollback: () => Promise<void> }> {
  const absent = new Set(missing);
  const entries = await Promise.all(
    localModels(graph).map(async (model) => {
      const id = model.modelId;
      const bytes = backup?.[id] ?? model.modelData ?? (await getNamModel(id));
      if (!bytes) {
        if (absent.has(id)) {
          return null;
        }
        throw new Error(`Missing local NAM model: ${model.modelName ?? id}`);
      }
      return [
        id,
        parseNamModel(model.modelName ?? id, bytes).modelData,
      ] as const;
    })
  );
  const data = new Map(entries.filter((entry) => entry !== null));
  const replacements = new Map<string, string>();
  const rollback = async () => {
    await Promise.all([...replacements.values()].map(deleteNamModel));
  };
  try {
    const saved = await Promise.allSettled(
      [...data].map(async ([id, bytes]) => {
        const freshId = createLocalNamModelId();
        replacements.set(id, freshId);
        await saveNamModel(freshId, bytes);
      })
    );
    const failed = saved.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") {
      throw failed.reason;
    }
    const prepared = structuredClone(graph);
    for (const local of localModels(prepared)) {
      const model: NeuralAmpConfig = local;
      const replacement = replacements.get(local.modelId);
      if (!replacement) {
        model.modelName = null;
      }
      model.modelId = replacement ?? null;
      model.modelData = null;
    }
    return { graph: prepared, rollback };
  } catch (error) {
    await rollback();
    throw error;
  }
}
