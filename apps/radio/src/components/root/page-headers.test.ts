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
  // @ts-expect-error the route's headers don't read their argument.
  expect(Object.fromEntries(headers)).toEqual(await Route.options.headers?.());
});
