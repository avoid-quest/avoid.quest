/**
 * Node chunk check, run after `vite build`.
 *
 * React Flow is browser-only and about 60 kB gzip, so Node mode keeps it in a
 * lazy client chunk. This fails the build when:
 *
 * - any `@xyflow` code reaches the Worker/SSR bundle (dist/server);
 * - no client chunk holds React Flow;
 * - a React Flow chunk is loaded eagerly: reachable through static imports
 *   from the route entries and preloads in the TanStack Start manifest;
 * - no client chunk imports it lazily;
 * - it and another chunk import each other.
 *
 * It also fails when the page doesn't name the files that each mode opens with
 * (opening-files.ts), when a file that the page starts with and another import each
 * other, when a vendor used only by lazy features (see
 * LAZY_VENDORS) loads eagerly with the page, and when openDAW's files have no
 * hash, as browsers keep them for a year (public/_headers).
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

const DIST = path.resolve(import.meta.dirname, "..", "dist");
const SERVER_DIR = path.join(DIST, "server");
const CLIENT_ASSETS = path.join(DIST, "client", "assets");

/** Strings only React Flow's runtime carries. */
const XYFLOW_MARKERS = ["react-flow__renderer", "@xyflow/"];
/** Strings that must never enter browser or Worker bundles. */
const NODE_SOURCES_MARKERS = [
  "@avoid.quest/sources/node",
  "createNodePinnedFetch",
  "NodePinnedHttpLayer",
  "node:dns",
];
/** Strings only these vendors carry; each must stay out of eager chunks. */
const LAZY_VENDORS = [
  // Node mode's resizable shell.
  { markers: ["data-separator"], name: "react-resizable-panels" },
  // Node mode's branch edges and the What's new popover.
  { markers: ["popover-content"], name: "Base UI Popover" },
  // Audio effects load the Studio runtime on demand.
  { markers: ["WasmEngine.ensureReady must succeed"], name: "openDAW Studio" },
];
const SETTINGS_DRAWER_MARKER =
  "Manage your radio stations and player settings.";
const NODE_ENGINE_MARKERS = ["Node mode isn't on."];
const DJ_WORKFLOW_MARKER = "DJ playback session is not ready";
const STATIC_IMPORT =
  /(?:^|[;}\s])(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?["']\.\/(?<file>[^"']+\.js)["']/gu;
const DYNAMIC_IMPORT = /import\(\s*["']\.\/(?<file>[^"']+\.js)["']\s*\)/gu;
const MAPPED_DEP = /["'](?:\/assets\/|assets\/)?(?<file>[\w.-]+\.js)["']/gu;
const MANIFEST_ASSET = /\/assets\/(?<file>[\w.-]+\.js)/gu;
const SCRIPT_FILE = /\.m?js$/u;
const HASHED_OPENDAW_FILE = /^opendaw\/[\da-f]{16}\//u;
const startModuleSchema = z.object({
  tsrStartManifest: z.custom<() => unknown>(
    (value) => typeof value === "function"
  ),
});
const loadedWithSchema = z.object({ preloads: z.array(z.string()) });
const startManifestSchema = z.object({
  routes: z.object({ "/": loadedWithSchema, __root__: loadedWithSchema }),
});
const releaseFilesSchema = z.object({ files: z.array(z.string()) });
const HOME_FEATURE_CHUNK =
  /^(?:immutable-)?(?:single-|dj-player-|root-bootstrap-|mode-lifecycle-requests-|settings-button-)/u;
const SINGLE_FEATURE_CHUNK =
  /^(?:immutable-)?(?:single-|root-bootstrap-|mode-lifecycle-requests-|settings-button-)/u;

function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function isScript(file: string): boolean {
  return SCRIPT_FILE.test(file);
}

function hasXyflow(source: string): boolean {
  return XYFLOW_MARKERS.some((marker) => source.includes(marker));
}

function hasNodeSources(source: string): boolean {
  return NODE_SOURCES_MARKERS.some((marker) => source.includes(marker));
}

function matches(source: string, pattern: RegExp): string[] {
  return [...source.matchAll(pattern)].map((match) => match.groups?.file ?? "");
}

/** The chunks that load with `source`, through any number of static imports. */
function reachedChunks(source: string): Set<string> {
  const reached = new Set<string>();
  const queue = matches(source, STATIC_IMPORT);
  while (queue.length > 0) {
    const name = queue.pop() ?? "";
    if (reached.has(name) || !chunks.has(name)) {
      continue;
    }
    reached.add(name);
    queue.push(...matches(chunks.get(name) ?? "", STATIC_IMPORT));
  }
  return reached;
}

const failures: string[] = [];

const serverScripts = listFiles(SERVER_DIR).filter(isScript);
for (const file of serverScripts) {
  const source = readFileSync(file, "utf-8");
  // The manifest holds the page's stylesheet, which names React Flow's classes.
  const isManifest = path.basename(file).startsWith("_tanstack-start-manifest");
  if (!isManifest && hasXyflow(source)) {
    failures.push(
      `React Flow reached the Worker bundle: ${path.relative(DIST, file)}`
    );
  }
  if (hasNodeSources(source)) {
    failures.push(
      `Node-only sources reached the Worker bundle: ${path.relative(DIST, file)}`
    );
  }
}

// Files of earlier releases are there too, for tabs that are still open.
const { files } = releaseFilesSchema.parse(
  JSON.parse(
    readFileSync(path.join(DIST, "client", "release-files.json"), "utf-8")
  )
);
const chunks = new Map(
  files
    .filter((file) => file.startsWith("assets/") && file.endsWith(".js"))
    .map((file) => path.basename(file))
    .map((name) => [
      name,
      readFileSync(path.join(CLIENT_ASSETS, name), "utf-8"),
    ])
);
if (!files.some((file) => HASHED_OPENDAW_FILE.test(file))) {
  failures.push("openDAW's files have no hash: kit's media or ui is too old");
}
for (const [name, source] of chunks) {
  if (hasNodeSources(source)) {
    failures.push(`Node-only sources reached client chunk ${name}`);
  }
}
const page = readFileSync(path.join(DIST, "client", "index.html"), "utf-8");
for (const mode of ["dj", "node", "single"]) {
  if (!page.includes(`"${mode}":["/assets/`)) {
    failures.push(`The page doesn't name what it opens ${mode} with`);
  }
}
const flowChunks = [...chunks].filter(([, source]) => hasXyflow(source));
if (flowChunks.length === 0) {
  failures.push("No client chunk holds React Flow");
}
const allClientSources = [...chunks.values()];
for (const vendor of LAZY_VENDORS) {
  const present = allClientSources.some((source) =>
    vendor.markers.some((marker) => source.includes(marker))
  );
  if (!present) {
    failures.push(`No client chunk holds expected marker for ${vendor.name}`);
  }
}
if (
  !allClientSources.some((source) => source.includes(SETTINGS_DRAWER_MARKER))
) {
  failures.push("No client chunk holds SettingsDrawer marker");
}
if (
  !allClientSources.some((source) =>
    NODE_ENGINE_MARKERS.some((marker) => source.includes(marker))
  )
) {
  failures.push("No client chunk holds Node engine marker");
}

const manifest = listFiles(SERVER_DIR).find((file) =>
  path.basename(file).startsWith("_tanstack-start-manifest")
);
if (manifest) {
  // Everything the manifest names loads with the page; follow static imports.
  const eager = new Set<string>();
  const queue = matches(readFileSync(manifest, "utf-8"), MANIFEST_ASSET);
  while (queue.length > 0) {
    const name = queue.pop() ?? "";
    if (eager.has(name) || !chunks.has(name)) {
      continue;
    }
    eager.add(name);
    queue.push(...matches(chunks.get(name) ?? "", STATIC_IMPORT));
  }
  for (const name of eager) {
    // One of the two would run before the other is there, and the app would not start.
    if (reachedChunks(chunks.get(name) ?? "").has(name)) {
      failures.push(`${name}, which the page starts with, imports itself`);
    }
  }
  for (const [name] of flowChunks) {
    if (eager.has(name)) {
      failures.push(`React Flow chunk ${name} loads eagerly with the page`);
    }
  }
  for (const vendor of LAZY_VENDORS) {
    for (const name of eager) {
      const source = chunks.get(name) ?? "";
      if (vendor.markers.some((marker) => source.includes(marker))) {
        failures.push(`${vendor.name} in ${name} loads eagerly with the page`);
      }
    }
  }

  // Import/export can compile a patch; opening Single or DJ must not load the Node engine.
  const { tsrStartManifest } = startModuleSchema.parse(await import(manifest));
  const { routes } = startManifestSchema.parse(tsrStartManifest());
  const homeQueue = [
    ...routes.__root__.preloads,
    ...routes["/"].preloads,
    ...[...chunks.keys()].filter((name) => HOME_FEATURE_CHUNK.test(name)),
  ].map((name) => name.replace("/assets/", ""));
  const home = new Set<string>();
  while (homeQueue.length > 0) {
    const name = homeQueue.pop() ?? "";
    if (home.has(name) || !chunks.has(name)) {
      continue;
    }
    home.add(name);
    const source = chunks.get(name) ?? "";
    if (NODE_ENGINE_MARKERS.some((marker) => source.includes(marker))) {
      failures.push(`Node graph engine in ${name} loads with Single/DJ`);
    }
    // The header mounts its lazy settings trigger immediately. Only intent or
    // an open request should load SettingsDrawer, including through Single/DJ imports.
    if (source.includes(SETTINGS_DRAWER_MARKER)) {
      failures.push(`Settings drawer in ${name} loads with Single/DJ`);
    }
    homeQueue.push(...matches(source, STATIC_IMPORT));
  }

  // A cold Single load must not fetch the DJ lifecycle, including via the
  // mode manager and the preload helper's static dependencies.
  const singleQueue = [
    ...routes.__root__.preloads,
    ...routes["/"].preloads,
    ...[...chunks.keys()].filter((name) => SINGLE_FEATURE_CHUNK.test(name)),
  ].map((name) => name.replace("/assets/", ""));
  const single = new Set<string>();
  while (singleQueue.length > 0) {
    const name = singleQueue.pop() ?? "";
    if (single.has(name) || !chunks.has(name)) {
      continue;
    }
    single.add(name);
    const source = chunks.get(name) ?? "";
    if (source.includes(DJ_WORKFLOW_MARKER)) {
      failures.push(`DJ lifecycle workflow in ${name} loads with Single`);
    }
    singleQueue.push(...matches(source, STATIC_IMPORT));
  }
} else {
  failures.push("TanStack Start manifest not found in dist/server");
}

// Vite loads a lazy chunk's own imports through a dependency map next to the
// dynamic import, so a lazy chunk shows up in either form.
const lazyTargets = new Set(
  [...chunks.values()].flatMap((source) => [
    ...matches(source, DYNAMIC_IMPORT),
    ...(source.includes("__vite__mapDeps") || source.includes("import(")
      ? matches(source, MAPPED_DEP)
      : []),
  ])
);
const djWorkflowChunks = [...chunks].filter(([, source]) =>
  source.includes(DJ_WORKFLOW_MARKER)
);
if (djWorkflowChunks.length === 0) {
  failures.push("No DJ lifecycle workflow client chunk found");
}
for (const [name] of djWorkflowChunks) {
  if (!lazyTargets.has(name)) {
    failures.push(`DJ lifecycle workflow chunk ${name} is not loaded lazily`);
  }
}
for (const [name, source] of flowChunks) {
  const importers = [...chunks].filter(([, other]) =>
    matches(other, STATIC_IMPORT).includes(name)
  );
  const loadedLazily =
    lazyTargets.has(name) ||
    importers.some(([importer]) => lazyTargets.has(importer));
  if (!(loadedLazily && source.length > 0)) {
    failures.push(`React Flow chunk ${name} is not loaded lazily`);
  }
  // It would run before the chunk it needs, and Node mode would not open.
  if (reachedChunks(source).has(name)) {
    failures.push(`React Flow chunk ${name} and another import each other`);
  }
}

// The canvas is Node mode's only door to React Flow: the chunk that lazily
// loads it also draws the Stage, Rack and inspector, which a phone opens
// first, so it must not reach React Flow through static imports.
const canvasChunks = [...chunks.keys()].filter(
  (name) =>
    name.startsWith("node-canvas-") || name.startsWith("immutable-node-canvas-")
);
if (canvasChunks.length === 0) {
  failures.push("No node-canvas client chunk found");
}
const flowNames = new Set(flowChunks.map(([name]) => name));
for (const [importer, source] of chunks) {
  const dynamic = matches(source, DYNAMIC_IMPORT);
  if (!canvasChunks.some((name) => dynamic.includes(name))) {
    continue;
  }
  for (const name of reachedChunks(source)) {
    if (flowNames.has(name)) {
      failures.push(
        `${importer} loads the canvas lazily but imports React Flow chunk ${name} statically`
      );
    }
  }
}

if (failures.length > 0) {
  // oxlint-disable-next-line no-console -- a script answers where it was started
  console.error(
    [
      `[check-node-chunk] ${failures.length} problem(s):`,
      ...failures.map((failure) => `  - ${failure}`),
    ].join("\n")
  );
  process.exit(1);
}

// oxlint-disable-next-line no-console -- a script answers where it was started
console.log(
  `[check-node-chunk] React Flow is only in lazy client chunks: ${flowChunks
    .map(([name]) => name)
    .join(", ")}
[check-node-chunk] DJ lifecycle workflow stays lazy on Single`
);
