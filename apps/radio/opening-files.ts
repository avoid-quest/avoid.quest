import { gzipSync } from "node:zlib";

import type { Plugin, Rolldown } from "vite";

/** What the page asks for with `import()` as it opens, in any mode and in each: sources of the files. */
const IN_ANY_MODE = [
  "/src/routes/index.tsx?tsr-split=component",
  "/src/lib/root/root-bootstrap.ts",
  "/src/lib/collections/playback-sessions.ts",
  "/src/lib/mode-lifecycle-requests.ts",
  "/src/components/settings/mode-select.tsx",
  "/src/components/settings/settings-button.tsx",
];
const IN_MODE = {
  dj: ["/src/components/radio/dj/dj-player.tsx", "/src/lib/player/dj.ts"],
  node: ["/src/components/radio/node/index.tsx", "/src/lib/player/node.ts"],
  single: [
    "/src/components/radio/single/index.tsx",
    "/src/lib/player/single.ts",
  ],
};
const LIST = "/src/lib/opening-files.ts";
/**
 * The most that Single may open with, in kB zipped: 567 in December 2026, and 15 more as Cloudflare
 * builds it, with Sentry's mark in each file. Each of these came in unseen once, by one import: Sentry,
 * openDAW's DSP, TanStack DB's query engine, YouTube's client. What opening doesn't need belongs in
 * `src/lib/later.ts`.
 */
const MOST_KB = 595;
const PACKAGE = /^.*\/node_modules\/(?<name>(?:@[^/]+\/)?[^/]+)\/.*$/u;

/** What takes most of these files, before it is made small. */
function largest(files: Rolldown.OutputChunk[]): string {
  const sizes = new Map<string, number>();
  for (const [id, { renderedLength }] of files.flatMap(({ modules }) =>
    Object.entries(modules)
  )) {
    const name = PACKAGE.test(id)
      ? id.replace(PACKAGE, "$<name>")
      : "Radio itself";
    sizes.set(name, (sizes.get(name) ?? 0) + renderedLength);
  }
  return [...sizes]
    .toSorted(([, a], [, b]) => b - a)
    .slice(0, 12)
    .map(([name, size]) => `${name} ${(size / 1000).toFixed(0)}`)
    .join(", ");
}

/**
 * Fills `src/lib/opening-files.ts`, so that the page itself names all it opens with. Otherwise a
 * browser hears of each part only when the part before it runs, one trip to the server after another.
 */
export function openingFilesPlugin(): Plugin {
  const files: Record<string, string[]> = {};
  return {
    apply: "build",
    name: "opening-files",
    transform(_code, id) {
      return this.environment.name !== "client" && id.endsWith(LIST)
        ? {
            code: `export const openingFiles = ${JSON.stringify(files)};`,
            map: null,
          }
        : undefined;
    },
    writeBundle(_options, bundle) {
      if (this.environment.name !== "client") {
        return;
      }
      const chunks = Object.values(bundle).filter(
        (file) => file.type === "chunk"
      );
      const withImports = (names: string[], known = new Set<string>()) => {
        for (const name of names) {
          const file = bundle[name];
          if (file?.type === "chunk" && !known.has(name)) {
            known.add(name);
            withImports(file.imports, known);
          }
        }
        return known;
      };
      // TanStack names these.
      const start = withImports(
        chunks.flatMap((chunk) => (chunk.isEntry ? chunk.fileName : []))
      );
      const fileOf = (source: string) => {
        const chunk = chunks.find(({ moduleIds }) =>
          moduleIds.some((id) => id.endsWith(source))
        );
        return chunk?.fileName ?? this.error(`No file has ${source}`);
      };
      for (const [mode, sources] of Object.entries(IN_MODE)) {
        const all = withImports([...IN_ANY_MODE, ...sources].map(fileOf));
        if (mode === "single") {
          const opens = chunks.filter(
            ({ fileName }) => all.has(fileName) || start.has(fileName)
          );
          const kB =
            opens.reduce((sum, { code }) => sum + gzipSync(code).length, 0) /
            1000;
          if (kB > MOST_KB) {
            this.error(
              `Single opens with ${kB.toFixed(0)} kB, and ${MOST_KB} is the most. The largest in it: ${largest(opens)}`
            );
          }
        }
        files[mode] = [...all]
          .filter((name) => !start.has(name))
          .map((name) => `/${name}`);
      }
    },
  };
}
