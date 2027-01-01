import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { reactCompilerPreset } from "@vitejs/plugin-react";
import type { LoggerEvent } from "babel-plugin-react-compiler";

import { moduleOf, present } from "@/lib/test-values";

const babel = moduleOf<{
  transformSync: (code: string, options: Record<string, unknown>) => unknown;
}>(
  createRequire(import.meta.resolve("@rolldown/plugin-babel"))("@babel/core"),
  "transformSync"
);

const before = present(
  Object.getOwnPropertyDescriptor(Error, "prepareStackTrace")
);
afterAll(() => {
  Object.defineProperty(Error, "prepareStackTrace", before);
});

const TEST_FILE = /\.test\.tsx?$/u;
const nodeDir = import.meta.dir;
const files = [...new Bun.Glob("**/*.{ts,tsx}").scanSync(nodeDir)]
  .filter((file) => !TEST_FILE.test(file))
  .toSorted();

function compileErrors(file: string): string[] {
  const errors: string[] = [];
  const logEvent = (_filename: string | null, event: LoggerEvent) => {
    if (event.kind === "CompileError") {
      errors.push(`${file}:${event.fnLoc?.start.line}: ${event.detail.reason}`);
    } else if (event.kind === "PipelineError") {
      errors.push(`${file}:${event.fnLoc?.start.line}: ${event.data}`);
    }
  };
  babel.transformSync(readFileSync(path.join(nodeDir, file), "utf-8"), {
    babelrc: false,
    configFile: false,
    filename: file,
    parserOpts: {
      plugins: file.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
      sourceType: "module",
    },
    presets: [reactCompilerPreset({ logger: { logEvent } }).preset],
  });
  return errors;
}

describe("React Compiler", () => {
  test("finds the node components", () => {
    expect(files).toContain("node-canvas.tsx");
  });

  test.each(files)("compiles every function in %s", (file) => {
    expect(compileErrors(file)).toEqual([]);
  });
});
