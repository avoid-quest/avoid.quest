import type { Plugin } from "vite";

/** What the page asks for with `import()` as it opens, in any mode and in each: sources of the files. */
const IN_ANY_MODE = [
  "/src/routes/index.tsx?tsr-split=component",
  "/src/lib/root/root-bootstrap.ts",
  "/src/lib/collections/playback-sessions.ts",
  "/src/lib/mode-lifecycle-requests.ts",
  "/src/components/root/root-client-effects.tsx",
  "/src/components/settings/mode-select.tsx",
  "/src/components/settings/settings-button.tsx",
];
const IN_MODE = {
  dj: ["/src/components/radio/dj/dj-player.tsx", "/src/lib/on-player/dj.ts"],
  node: ["/src/components/radio/node/index.tsx", "/src/lib/on-player/node.ts"],
  single: [
    "/src/components/radio/single/index.tsx",
    "/src/lib/on-player/single.ts",
  ],
};
const LIST = "/src/lib/opening-files.ts";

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
        files[mode] = [...all]
          .filter((name) => !start.has(name))
          .map((name) => `/${name}`);
      }
    },
  };
}
