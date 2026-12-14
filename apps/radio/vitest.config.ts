import { defineConfig } from "vitest/config";

// Effect tests run on vitest (`@effect/vitest`); every other test runs on `bun test`.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["src/**/*.effect.test.ts"],
    restoreMocks: true,
  },
});
