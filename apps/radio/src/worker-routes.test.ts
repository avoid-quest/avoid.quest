import { expect, test } from "bun:test";

import config from "../wrangler.jsonc";

/** Files that the build makes of a route (vite.config.ts). */
const files = new Set(["/", "/$"]);

/** In development a route works without this, so nobody would see that it is missing. */
test("Cloudflare asks the Worker for every route", async () => {
  const tree = await Bun.file(
    new URL("routeTree.gen.ts", import.meta.url)
  ).text();
  const routes = Array.from(
    tree.matchAll(/^ {2}'(?<route>.+)': typeof/gmu),
    ({ groups }) => groups?.route ?? ""
  );
  expect(routes).toContain("/legal");

  const isAsked = (route: string) =>
    config.assets.run_worker_first.some((rule: string) =>
      rule.endsWith("*") ? route.startsWith(rule.slice(0, -1)) : route === rule
    );
  expect(
    routes.filter((route) => !(files.has(route) || isAsked(route)))
  ).toEqual([]);
});
