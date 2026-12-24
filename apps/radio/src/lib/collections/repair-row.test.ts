import { expect, test } from "bun:test";

import { z } from "zod";

import { repairRow } from "./repair-row";

const schema = z.object({
  id: z.string(),
  list: z.array(z.object({ level: z.number(), name: z.string() })),
  note: z.string().optional(),
});
const fallback: z.infer<typeof schema> = {
  id: "a",
  list: [{ level: 1, name: "one" }],
};
const repair = (row: unknown) => repairRow(schema, row, fallback);
const two = { level: 2, name: "two" };

test("leaves a good row alone, with what it doesn't know", () => {
  expect(repair({ id: "b", list: [two], newer: true })).toBeUndefined();
});

test.each([
  [
    "one value",
    { list: [{ level: "loud", name: "x" }] },
    [{ level: 1, name: "x" }],
  ],
  ["a whole entry", { list: [null, two] }, [{ level: 1, name: "one" }, two]],
  // The fallback has one entry, so there is nothing to put in the others' place.
  ["entries beyond", { list: [two, null, { level: 3 }, two] }, [two, two]],
  ["the list", { list: "none" }, fallback.list],
  ["what is missing", {}, fallback.list],
])("replaces %s and no more", (_what, damaged, list) => {
  const stored = { id: "b", note: "kept", ...damaged };
  const before = structuredClone(stored);
  expect(repair(stored)).toEqual({ id: "b", list, note: "kept" });
  expect(stored).toEqual(before);
});

test("leaves out what may be missing", () => {
  expect(repair({ id: "b", list: [two], note: 7 })).toEqual({
    id: "b",
    list: [two],
  });
});

test.each([[null], ["text"], [7], [[]]])("starts anew from %j", (row) => {
  expect(repair(row)).toEqual(fallback);
});
