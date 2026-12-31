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

/** An object that was saved as JSON. What is in it is still to be looked at. */
export const recordOf = (
  json: string | null | undefined
): Record<string, unknown> =>
  z.record(z.string(), z.unknown()).parse(JSON.parse(json ?? "null"));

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
