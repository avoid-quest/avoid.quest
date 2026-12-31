import base from "@avoid.quest/config/oxfmt";
import { defineConfig } from "oxfmt";

export default defineConfig({
  ...base,
  ignorePatterns: [
    ...(base.ignorePatterns ?? []),
    "**/*.astro",
    ".astro/**",
    ".wrangler/**",
    "oxlint-todo.json",
    "apps/radio/cloudflare-env.d.ts",
    "apps/radio/src/routeTree.gen.ts",
  ],
});
