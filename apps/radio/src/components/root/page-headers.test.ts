import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { Route } from "@/routes/__root";

test("the prerendered pages get the same headers as the Worker's, 404.html at any address", async () => {
  const file = await readFile(
    resolve(import.meta.dir, "../../../public/_headers"),
    "utf-8"
  );
  const [, rules = ""] = file.split(/^\/\*$/mu);
  const headers = rules
    .split("\n")
    .filter((line) => line.startsWith("  "))
    .map((line) => line.trim().split(": "));
  const pageHeaders = Route.options.headers;
  if (!pageHeaders) {
    throw new Error("the pages send no headers");
  }
  // They don't read their argument.
  const sent: unknown = await Reflect.apply(pageHeaders, undefined, []);
  expect(Object.fromEntries(headers)).toEqual(sent);
});
