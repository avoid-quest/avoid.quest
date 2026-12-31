import { deepEquals } from "@tanstack/react-db";
import type { z } from "zod";

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

const valueAt = (value: unknown, path: readonly PropertyKey[]): unknown => {
  let found = value;
  for (const key of path) {
    found = isObject(found) ? Reflect.get(found, key) : undefined;
  }
  return found;
};

/**
 * A saved row with everything that `schema` takes, or undefined if it takes it
 * all. What it refuses comes from `fallback`, or is left out if there is none:
 * one value at first, and what holds it only if that isn't enough.
 */
export function repairRow<TRow>(
  schema: z.ZodType<TRow>,
  stored: unknown,
  fallback: TRow
): TRow | undefined {
  let result = schema.safeParse(stored);
  if (result.success) {
    return undefined;
  }
  const row = structuredClone(stored);
  while (!result.success) {
    let path = result.error.issues[0]?.path ?? [];
    // Tried already, or missing in both: it takes more.
    while (
      path.length > 0 &&
      deepEquals(valueAt(row, path), valueAt(fallback, path))
    ) {
      path = path.slice(0, -1);
    }
    const key = path.at(-1);
    const holder = valueAt(row, path.slice(0, -1));
    if (key === undefined || !isObject(holder)) {
      return fallback;
    }
    const good = valueAt(fallback, path);
    if (good === undefined && Array.isArray(holder)) {
      holder.splice(Number(key), 1);
    } else if (good === undefined) {
      Reflect.deleteProperty(holder, key);
    } else {
      Reflect.set(holder, key, structuredClone(good));
    }
    result = schema.safeParse(row);
  }
  return result.data;
}
