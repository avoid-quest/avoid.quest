import { z } from "zod";

export function present<Value>(value: Value): NonNullable<Value> {
  if (value === null || value === undefined) {
    throw new Error("It isn't there");
  }
  return value;
}

export function instanceOf<Kind>(
  kind: abstract new (...input: never[]) => Kind,
  value: unknown
): Kind {
  if (!(value instanceof kind)) {
    throw new TypeError(`It isn't a ${kind.name}`);
  }
  return value;
}

export function partOf(whole: unknown, ...path: (number | string)[]): unknown {
  let part = whole;
  for (const name of path) {
    part =
      typeof part === "object" && part ? Reflect.get(part, name) : undefined;
  }
  return part;
}

export function empty<Key>(collection: {
  delete: (key: Key) => unknown;
  state: ReadonlyMap<Key, unknown>;
}) {
  for (const key of [...collection.state.keys()]) {
    collection.delete(key);
  }
}

export const recordOf = (
  json: string | null | undefined
): Record<string, unknown> =>
  z.record(z.string(), z.unknown()).parse(JSON.parse(json ?? "null"));

export function moduleOf<Module>(loaded: unknown, name: keyof Module): Module {
  if (!(typeof loaded === "object" && loaded && name in loaded)) {
    throw new TypeError(`It has no ${String(name)}`);
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- TypeScript only knows a module by a fixed path, and this one is put together.
  return loaded as Module;
}

export function standIn<Whole>(parts: {
  [Part in keyof Whole]?: unknown;
}): Whole {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- A stand-in has only what the test is about, and that is the point of it.
  return parts as Whole;
}
