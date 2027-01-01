import { z } from "zod";

/** What a test is sure to find. It fails here where that is missing, and not somewhere later. */
export function present<Value>(value: Value): NonNullable<Value> {
  if (value === null || value === undefined) {
    throw new Error("It isn't there");
  }
  return value;
}

/** The same for a thing of a certain kind, such as an input among the elements. */
export function instanceOf<Kind>(
  kind: abstract new (...input: never[]) => Kind,
  value: unknown
): Kind {
  if (!(value instanceof kind)) {
    throw new TypeError(`It isn't a ${kind.name}`);
  }
  return value;
}

/** What a value of many shapes has at `path`, and nothing where the path ends before. */
export function partOf(whole: unknown, ...path: (number | string)[]): unknown {
  let part = whole;
  for (const name of path) {
    part =
      typeof part === "object" && part ? Reflect.get(part, name) : undefined;
  }
  return part;
}

/** Takes every row out of a collection. */
export function empty<Key>(collection: {
  delete: (key: Key) => unknown;
  state: ReadonlyMap<Key, unknown>;
}) {
  for (const key of [...collection.state.keys()]) {
    collection.delete(key);
  }
}

/** An object that was saved as JSON. What is in it is still to be looked at. */
export const recordOf = (
  json: string | null | undefined
): Record<string, unknown> =>
  z.record(z.string(), z.unknown()).parse(JSON.parse(json ?? "null"));

/** A module that a test opens again, as a new page does. `name` is one of its exports. */
export function moduleOf<Module>(loaded: unknown, name: keyof Module): Module {
  if (!(typeof loaded === "object" && loaded && name in loaded)) {
    throw new TypeError(`It has no ${String(name)}`);
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- TypeScript only knows a module by a fixed path, and this one is put together.
  return loaded as Module;
}

/**
 * Stands in for a `Whole` that a test needs little of. A part that isn't given
 * isn't there: code that comes to need it fails the test.
 */
export function standIn<Whole>(parts: {
  [Part in keyof Whole]?: unknown;
}): Whole {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- A stand-in has only what the test is about, and that is the point of it.
  return parts as Whole;
}
