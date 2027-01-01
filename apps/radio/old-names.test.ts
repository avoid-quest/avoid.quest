import { afterEach, beforeEach, expect, test } from "bun:test";

import { standIn } from "@/lib/test-values";

import { oldNamesPlugin } from "./old-names";

const CI = process.env.CI;
const fetchBefore = globalThis.fetch;
let answers: Record<string, () => Response> = {};
let asked: string[] = [];
let site: ReturnType<typeof Bun.serve>;

beforeEach(() => {
  answers = {};
  asked = [];
  process.env.CI = "1";
  // Other tests take the network away for the whole process.
  globalThis.fetch = Bun.fetch;
  site = Bun.serve({
    fetch: (request) => {
      const { pathname } = new URL(request.url);
      asked.push(pathname);
      return answers[pathname]?.() ?? new Response(`live ${pathname}`);
    },
    port: 0,
  });
});
afterEach(async () => {
  await site.stop(true);
  globalThis.fetch = fetchBefore;
  if (CI === undefined) {
    delete process.env.CI;
  } else {
    process.env.CI = CI;
  }
});

/** What a build puts into its output, by name, and what it warns of. */
async function build() {
  const files = new Map<string, string>();
  const warnings: string[] = [];
  const { generateBundle } = oldNamesPlugin(site.url.origin);
  if (typeof generateBundle !== "function") {
    throw new TypeError("The plugin no longer adds to the build");
  }
  const context = standIn<ThisParameterType<typeof generateBundle>>({
    emitFile: (file: { fileName: string; source: Uint8Array }) =>
      files.set(file.fileName, new TextDecoder().decode(file.source)),
    warn: (text: string) => warnings.push(text),
  });
  await generateBundle.call(context, standIn({}), {}, true);
  return { files, warnings };
}

test("hands on what the live site has under the old names", async () => {
  const { files, warnings } = await build();
  expect(files.size).toBe(36);
  for (const name of [
    "dsp-processor-bundle.js",
    "opendaw/processors.js",
    "opendaw/wasm/engine.wasm",
  ]) {
    expect(files.get(name)).toBe(`live /${name}`);
  }
  expect(warnings).toEqual([]);
});

const missing = () => new Response("no", { status: 404 });

test("asks twice for a file, then goes on without it", async () => {
  let tries = 0;
  answers["/opendaw/nam.wasm"] = () =>
    (tries += 1) === 1 ? missing() : new Response("second");
  answers["/opendaw/processors.js"] = missing;
  const { files, warnings } = await build();
  expect(files.get("opendaw/nam.wasm")).toBe("second");
  expect(files.has("opendaw/processors.js")).toBe(false);
  expect(files.size).toBe(35);
  expect(warnings).toEqual([
    "Lost the old name opendaw/processors.js: Error: it answered 404",
  ]);
});

test("leaves a build that isn't a release alone", async () => {
  delete process.env.CI;
  const built = await build();
  expect(built.files.size).toBe(0);
  expect(asked).toEqual([]);
});
