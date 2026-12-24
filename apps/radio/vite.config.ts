import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  openDawAssetsPlugin,
  openDawManualChunks,
} from "@avoid.quest/media/opendaw/vite";
import { quietUpdates } from "@avoid.quest/ui/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import babel from "@rolldown/plugin-babel";
import { sentryTanstackStart } from "@sentry/tanstackstart-react/vite";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { build, defineConfig } from "vite";
import type { Plugin } from "vite";

import { gitChangelogPlugin } from "./git-changelog.ts";
import { oldNamesPlugin } from "./old-names.ts";

const SITE = "https://radio.avoid.quest";
const PRELOAD_HELPER_MODULE = /\0vite\/preload-helper\.js$/;
const SHARED_AUDIO_MODULE = /\/node_modules\/@opendaw\/lib-(?:std|dsp)\//;
const WORKLET_OUT_DIR = ".worklet-build";
const WORKLET_FILENAME = "dsp-processor-bundle.js";
const APP_VERSION = process.env.npm_package_version || "0.7.2";

const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;
const sentryOrg = process.env.SENTRY_ORG;
const sentryProject = process.env.SENTRY_PROJECT;
const sentryReleaseName = process.env.SENTRY_RELEASE ?? `radio@${APP_VERSION}`;
const sentryBuildEnabled = Boolean(
  sentryAuthToken && sentryOrg && sentryProject
);
const missingSentryBuildEnv = [
  ["SENTRY_AUTH_TOKEN", sentryAuthToken],
  ["SENTRY_ORG", sentryOrg],
  ["SENTRY_PROJECT", sentryProject],
]
  .filter(([, value]) => !value)
  .map(([name]) => name);

const globalSentryWarningState = globalThis as typeof globalThis & {
  __avoidQuestRadioSentryBuildWarningEmitted?: boolean;
};

if (
  process.env.NODE_ENV === "production" &&
  !sentryBuildEnabled &&
  !globalSentryWarningState.__avoidQuestRadioSentryBuildWarningEmitted
) {
  globalSentryWarningState.__avoidQuestRadioSentryBuildWarningEmitted = true;
  console.warn(
    `[radio] Sentry sourcemap upload disabled: missing ${missingSentryBuildEnv.join(", ")}`
  );
}

const VENDOR_CHUNK_GROUPS: {
  name: string;
  match: (normalizedId: string) => boolean;
}[] = [
  {
    match: (id) => id.includes("/node_modules/hls.js/"),
    name: "vendor-hls",
  },
  {
    match: (id) =>
      id.includes("/node_modules/react/") ||
      id.includes("/node_modules/react-dom/") ||
      id.includes("/node_modules/scheduler/"),
    name: "vendor-react",
  },
  {
    match: (id) =>
      id.includes("/node_modules/@tanstack/db/") ||
      id.includes("/node_modules/@tanstack/react-db/"),
    // React DB is client-only here. Keep it out of the TanStack Start chunk so
    // attaching the Worker entry does not evaluate its browser-side modules.
    name: "vendor-tanstack-db",
  },
  {
    match: (id) => id.includes("/node_modules/@tanstack/"),
    name: "vendor-tanstack",
  },
  {
    match: (id) =>
      id.includes("/node_modules/@xyflow/") ||
      id.includes("/node_modules/classcat/") ||
      id.includes("/node_modules/d3-") ||
      // React Flow's own. In the canvas chunk the two would import each other.
      id.includes("/node_modules/react-compiler-runtime/") ||
      id.includes("/node_modules/zustand/"),
    // Node mode's canvas only. Kept apart so it loads with the lazy canvas
    // chunk instead of joining the eager shared vendor chunk.
    name: "vendor-xyflow",
  },
  {
    match: (id) => id.includes("/node_modules/react-resizable-panels/"),
    // Node mode's shell only. Apart from vendor-xyflow, which the shell must
    // not import statically, and out of the eager shared vendor chunk.
    name: "vendor-resizable",
  },
  {
    match: (id) => id.includes("/node_modules/@base-ui/react/popover/"),
    // Node mode's branch edges and the What's new popover only, both lazy.
    // Shared Base UI floating/dismiss utilities stay shared with menus and tooltips.
    name: "vendor-popover",
  },
  {
    match: (id) => id.includes("/node_modules/lucide-react/"),
    name: "vendor-ui",
  },
];

function manualVendorChunks(id: string): string | undefined {
  if (!id.includes("node_modules")) {
    return;
  }
  const normalizedId = id.replaceAll(path.sep, "/");
  // openDAW's studio/NAM packages (browser-only) and its pure lib-* packages.
  const openDawGroup = openDawManualChunks(normalizedId);
  if (openDawGroup) {
    return openDawGroup;
  }
  for (const group of VENDOR_CHUNK_GROUPS) {
    // oxlint-disable-next-line unicorn/prefer-regexp-test -- group.match is a custom chunk predicate, not String#match
    if (group.match(normalizedId)) {
      return group.name;
    }
  }
  // Let importer boundaries split everything else. A catch-all here pulls
  // parsers, archives and cloud integrations into the initial page graph.
  return undefined;
}

function manualClientVendorChunks(id: string): string | undefined {
  const group = manualVendorChunks(id);
  if (group === "vendor-audio") {
    // Only std/dsp are shared with cold Single mode. Keep Studio's libraries
    // together to avoid circular imports between automatic shared chunks.
    // Keep Studio/NAM's browser-only group and the Worker's grouping intact.
    const normalizedId = id.replaceAll(path.sep, "/");
    return SHARED_AUDIO_MODULE.test(normalizedId)
      ? "vendor-audio-base"
      : "vendor-audio-studio";
  }
  return group;
}

/**
 * Plugin to build the AudioWorklet processor bundle
 */
function audioWorkletPlugin(): Plugin {
  let workletContent: string | null = null;
  let resolvedRootDir = process.cwd();
  let resolvedOutDir = path.resolve(process.cwd(), "dist");

  return {
    async buildStart() {
      // Build worklet to a temporary directory
      await build({
        build: {
          copyPublicDir: false,
          emptyOutDir: true,
          lib: {
            entry: "src/lib/audio/dsp/worklet-entry.ts",
            fileName: () => WORKLET_FILENAME,
            formats: ["iife"],
            name: "DSPWorklet",
          },
          minify: "esbuild",
          outDir: path.resolve(resolvedRootDir, WORKLET_OUT_DIR),
          sourcemap: false,
        },
        configFile: false,
        logLevel: "warn",
        publicDir: false,
      });

      // Read the built worklet for serving in dev mode
      const workletPath = path.resolve(
        resolvedRootDir,
        WORKLET_OUT_DIR,
        WORKLET_FILENAME
      );
      if (existsSync(workletPath)) {
        workletContent = readFileSync(workletPath, "utf-8");
      }
    },

    configResolved(config) {
      resolvedRootDir = config.root;
      resolvedOutDir = path.resolve(config.root, config.build.outDir);
    },

    // Serve the worklet during development
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === `/${WORKLET_FILENAME}` && workletContent) {
          res.setHeader("Content-Type", "application/javascript");
          res.end(workletContent);
          return;
        }
        next();
      });
    },
    name: "audio-worklet-plugin",

    // Copy worklet to dist during production build
    writeBundle(options) {
      if (!workletContent) {
        return;
      }

      const targetDirs = new Set<string>([resolvedOutDir]);
      if (path.basename(resolvedOutDir) === "server") {
        targetDirs.add(path.resolve(resolvedOutDir, "..", "client"));
      } else if (path.basename(resolvedOutDir) !== "client") {
        targetDirs.add(path.resolve(resolvedOutDir, "client"));
      }

      if (options.dir) {
        const bundleDir = path.resolve(options.dir);
        targetDirs.add(bundleDir);
        if (path.basename(bundleDir) === "server") {
          targetDirs.add(path.resolve(bundleDir, "..", "client"));
        }
      }

      for (const targetDir of targetDirs) {
        const outPath = path.resolve(targetDir, WORKLET_FILENAME);
        mkdirSync(path.dirname(outPath), { recursive: true });
        writeFileSync(outPath, workletContent);
      }
    },
  };
}

/** Give content-hashed client output its own cache namespace. Stable audio
 * artifacts emitted by the worklet/openDAW plugins keep their existing URLs.
 */
function clientChunkBoundariesPlugin(): Plugin {
  return {
    configEnvironment(name) {
      const client = name === "client";
      return {
        build: {
          rollupOptions: {
            output: {
              // SSR's CSS ?url imports must name the same client assets.
              assetFileNames: "assets/immutable-[name]-[hash][extname]",
              ...(client
                ? {
                    chunkFileNames: "assets/immutable-[name]-[hash].js",
                    entryFileNames: "assets/immutable-[name]-[hash].js",
                  }
                : {}),
              codeSplitting: {
                groups: [
                  // Capture the helper before a lazy vendor absorbs it.
                  {
                    name: "vite-preload-helper",
                    priority: 20,
                    test: PRELOAD_HELPER_MODULE,
                  },
                  {
                    debugName: client ? "client-vendors" : "worker-vendors",
                    // A client group must not absorb shared dependencies
                    // (Zod/React), making eager consumers import lazy vendors.
                    // The Worker's strict entry signatures require recursive
                    // grouping; preserve its existing vendor/SSR boundaries.
                    includeDependenciesRecursively: !client,
                    name: client
                      ? manualClientVendorChunks
                      : manualWorkerVendorChunks,
                    priority: 10,
                  },
                ],
              },
            },
          },
        },
      };
    },
    name: "client-chunk-boundaries",
  };
}

function manualWorkerVendorChunks(id: string): string | undefined {
  return (
    manualVendorChunks(id) ??
    (id.includes("node_modules") ? "vendor" : undefined)
  );
}

export default defineConfig({
  build: {
    // One stylesheet, which the page carries. Split, every lazy chunk would
    // fetch it again and wait for it.
    cssCodeSplit: false,
    // Vite's own minifier: the Cloudflare plugin targets syntax esbuild lacks.
    // Set explicitly so the Worker (SSR) bundle is minified as well.
    minify: true,
    // "hidden" generates source maps for Sentry upload but omits
    // sourceMappingURL from production bundles (unlike true/inline).
    sourcemap: "hidden",
  },
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __SENTRY_RELEASE__: JSON.stringify(sentryReleaseName),
  },
  plugins: [
    audioWorkletPlugin(),
    openDawAssetsPlugin({ resolveFrom: import.meta.url }),
    oldNamesPlugin(SITE),
    quietUpdates({ site: SITE }),
    gitChangelogPlugin(),
    clientChunkBoundariesPlugin(),
    cloudflare({
      // Any free port: the prerender step opens a preview server, and two
      // builds side by side both took the default one.
      inspectorPort: 0,
      viteEnvironment: { name: "ssr" },
    }),
    tailwindcss(),
    tanstackStart({
      // `/` is the same for everyone, so it is a file and the Worker draws
      // nothing. public/_headers repeats the headers __root.tsx gives it.
      pages: [{ path: "/" }],
      prerender: {
        autoStaticPathsDiscovery: false,
        crawlLinks: false,
        enabled: true,
      },
      // The first screen waits for no second file.
      server: { build: { inlineCss: true } },
    }),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    ...(sentryBuildEnabled
      ? sentryTanstackStart({
          authToken: sentryAuthToken,
          autoInstrument: { middleware: false },
          // Tracing is off (`tracesSampleRate: 0`), so skip the server-side
          // dependency instrumentation that Sentry v11 injects at build time.
          buildTimeInstrumentation: false,
          org: sentryOrg,
          project: sentryProject,
          release: { name: sentryReleaseName },
          sourcemaps: {
            delete: true,
          },
          telemetry: false,
        })
      : []),
  ],
  resolve: {
    tsconfigPaths: true,
  },
});
