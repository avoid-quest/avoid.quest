import { afterAll, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createBuilder } from "vite";
import { z } from "zod";

import { openingFilesPlugin } from "./opening-files.ts";

/** What the built server knows. */
const serverSchema = z.object({
  openingFiles: z.object({
    dj: z.array(z.string()),
    node: z.array(z.string()),
    single: z.array(z.string()),
  }),
});

const root = await mkdtemp(path.join(tmpdir(), "opening-files-"));
afterAll(() => rm(root, { force: true, recursive: true }));

/** Radio's parts, each with a text of its own; Single and DJ share one. */
const PARTS = {
  "components/radio/dj/dj-player.tsx":
    'import "../shared.ts"; export default "dj";',
  "components/radio/node/index.tsx": 'export default "node";',
  "components/radio/shared.ts": 'console.log("for both");',
  "components/radio/single/index.tsx":
    'import "../shared.ts"; export default "single";',
  "components/settings/mode-select.tsx":
    'import "../../start.ts"; export default "modes";',
  "components/settings/settings-button.tsx": 'export default "settings";',
  "lib/collections/playback-sessions.ts": 'export default "sessions";',
  "lib/mode-lifecycle-requests.ts": 'export default "requests";',
  "lib/player/dj.ts": 'export default "dj plays";',
  "lib/player/node.ts": 'export default "node plays";',
  "lib/player/single.ts": 'export default "single plays";',
  "lib/opening-files.ts": "export const openingFiles = {};",
  "lib/root/root-bootstrap.ts": 'export default "bootstrap";',
  "routes/index.tsx": 'export default "home";',
  "start.ts": 'console.log("there from the start");',
};

/** Builds the browser's part and then the server's, and gives what the server knows of the first. */
async function build(parts: Record<string, string>) {
  await rm(root, { force: true, recursive: true });
  const lazy = Object.keys(parts).filter(
    (name) => !/shared|opening|start/u.test(name)
  );
  const files = {
    ...parts,
    "client.ts":
      'import "./start.ts";\n' +
      lazy
        .map((name) => {
          const query =
            name === "routes/index.tsx" ? "?tsr-split=component" : "";
          return `import("./${name}${query}");`;
        })
        .join("\n"),
    "server.ts": 'export { openingFiles } from "./lib/opening-files.ts";',
  };
  for (const [name, code] of Object.entries(files)) {
    const file = path.join(root, "src", name);
    await mkdir(path.dirname(file), { recursive: true });
    await Bun.write(file, code);
  }
  await Bun.write(path.join(root, "package.json"), '{"type":"module"}');
  const input = (name: string) => path.join(root, "src", name);
  const builder = await createBuilder({
    configFile: false,
    environments: {
      client: {
        build: {
          outDir: "client",
          rolldownOptions: { input: input("client.ts") },
        },
      },
      ssr: { build: { outDir: "server", ssr: input("server.ts") } },
    },
    logLevel: "silent",
    plugins: [openingFilesPlugin()],
    root,
  });
  for (const environment of ["client", "ssr"]) {
    const each = builder.environments[environment];
    if (each) {
      await builder.build(each);
    }
  }
  const { openingFiles } = serverSchema.parse(
    await import(
      `${path.join(root, "server/server.js")}?${crypto.randomUUID()}`
    )
  );
  const texts = async (names: string[]) => {
    const codes = await Promise.all(
      names.map((name) => Bun.file(path.join(root, "client", name)).text())
    );
    return codes.join("\n");
  };
  return { openingFiles, texts };
}

test("the page knows all that each mode opens with, and nothing of the others", async () => {
  const { openingFiles, texts } = await build(PARTS);
  expect(Object.keys(openingFiles).toSorted()).toEqual([
    "dj",
    "node",
    "single",
  ]);
  const single = await texts(openingFiles.single);
  for (const part of [
    "home",
    "bootstrap",
    "settings",
    "for both",
    "single plays",
  ]) {
    expect(single).toContain(part);
  }
  expect(single).not.toContain("dj plays");
  expect(await texts(openingFiles.dj)).toContain("dj plays");
  expect(await texts(openingFiles.node)).not.toContain("for both");
  // What the page starts with is named already.
  expect(single).not.toContain("there from the start");
});

test("Single may not get heavier than it is", async () => {
  const text = "Radio ".repeat(150_000);
  const heavy = Array.from({ length: 1_000_000 / 64 }, () =>
    crypto.getRandomValues(new Uint8Array(48)).toBase64()
  ).join("");
  const add = (name: keyof typeof PARTS, more: string) =>
    build({ ...PARTS, [name]: `${PARTS[name]} console.log("${more}");` });
  // Its own weight counts, zipped, and no other mode's.
  await add("components/radio/single/index.tsx", text);
  await add("components/radio/dj/dj-player.tsx", heavy);
  await expect(add("components/radio/single/index.tsx", heavy)).rejects.toThrow(
    /Single opens with \d+ kB.*Radio itself/u
  );
});

test("a part that has moved stops the build", async () => {
  const { "lib/player/single.ts": _gone, ...rest } = PARTS;
  await expect(build(rest)).rejects.toThrow("/src/lib/player/single.ts");
});
