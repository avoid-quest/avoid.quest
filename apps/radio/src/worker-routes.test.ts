import { expect, test } from "bun:test";

import { z } from "zod";

import config from "../wrangler.jsonc";

const { assets } = z
  .object({ assets: z.object({ run_worker_first: z.array(z.string()) }) })
  .parse(config);

const files = new Set(["/", "/$"]);

const isAsked = (route: string) =>
  assets.run_worker_first.some((rule) =>
    rule.endsWith("*") ? route.startsWith(rule.slice(0, -1)) : route === rule
  );

test("Cloudflare asks the Worker for every route", async () => {
  const tree = await Bun.file(
    new URL("routeTree.gen.ts", import.meta.url)
  ).text();
  const routes = Array.from(
    tree.matchAll(/^ {2}'(?<route>.+)': typeof/gmu),
    ({ groups }) => groups?.route ?? ""
  );
  expect(routes).toContain("/legal");

  expect(
    routes.filter((route) => !(files.has(route) || isAsked(route)))
  ).toEqual([]);
});
