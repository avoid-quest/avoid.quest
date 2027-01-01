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
import { defineConfig } from "vite";
import type { Plugin } from "vite";

import { gitChangelogPlugin } from "./git-changelog.ts";
import { oldNamesPlugin } from "./old-names.ts";
import { openingFilesPlugin } from "./opening-files.ts";

const SITE = "https://radio.avoid.quest";
const PRELOAD_HELPER_MODULE = /\0vite\/preload-helper\.js$/u;
const REACT = /\/node_modules\/(?:react|react-dom|scheduler)\//u;
const SHARED_AUDIO_MODULE = /\/node_modules\/@opendaw\/lib-(?:std|dsp)\//u;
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

const SENTRY_WARNING_SHOWN = "__avoidQuestRadioSentryBuildWarningEmitted";

if (
  process.env.NODE_ENV === "production" &&
  !sentryBuildEnabled &&
  !Reflect.has(globalThis, SENTRY_WARNING_SHOWN)
) {
  Reflect.set(globalThis, SENTRY_WARNING_SHOWN, true);
  // oxlint-disable-next-line no-console -- the log of a build is where this is looked for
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
      id.includes("/node_modules/react-compiler-runtime/") ||
      id.includes("/node_modules/zustand/"),
    name: "vendor-xyflow",
  },
  {
    match: (id) => id.includes("/node_modules/react-resizable-panels/"),
    name: "vendor-resizable",
  },
  {
    match: (id) => id.includes("/node_modules/@base-ui/react/popover/"),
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
  const openDawGroup = openDawManualChunks(normalizedId);
  if (openDawGroup) {
    return openDawGroup;
  }
  for (const group of VENDOR_CHUNK_GROUPS) {
    if (group.match(normalizedId)) {
      return group.name;
    }
  }
  return undefined;
}

function manualClientVendorChunks(id: string): string | undefined {
  const group = manualVendorChunks(id);
  if (group === "vendor-audio") {
    const normalizedId = id.replaceAll(path.sep, "/");
    return SHARED_AUDIO_MODULE.test(normalizedId)
      ? "vendor-audio-base"
      : "vendor-audio-studio";
  }
  return group;
}

function manualWorkerVendorChunks(id: string): string | undefined {
  return (
    manualVendorChunks(id) ??
    (id.includes("node_modules") ? "vendor" : undefined)
  );
}

function clientChunkBoundariesPlugin(): Plugin {
  return {
    configEnvironment(name) {
      const client = name === "client";
      return {
        build: {
          rolldownOptions: {
            output: {
              assetFileNames: "assets/immutable-[name]-[hash][extname]",
              ...(client
                ? {
                    chunkFileNames: "assets/immutable-[name]-[hash].js",
                    entryFileNames: "assets/immutable-[name]-[hash].js",
                  }
                : {}),
              codeSplitting: {
                groups: [
                  {
                    name: "vite-preload-helper",
                    priority: 20,
                    test: PRELOAD_HELPER_MODULE,
                  },
                  ...(client
                    ? [
                        { name: "vendor-react", priority: 16, test: REACT },
                        {
                          name: "start",
                          priority: 15,
                          tags: ["$initial" as const],
                        },
                      ]
                    : []),
                  {
                    debugName: client ? "client-vendors" : "worker-vendors",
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

export default defineConfig({
  build: {
    cssCodeSplit: false,
    minify: true,
    sourcemap: "hidden",
  },
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __SENTRY_RELEASE__: JSON.stringify(sentryReleaseName),
  },
  plugins: [
    openDawAssetsPlugin({ resolveFrom: import.meta.url }),
    oldNamesPlugin(SITE),
    quietUpdates({ site: SITE }),
    gitChangelogPlugin(),
    openingFilesPlugin(),
    clientChunkBoundariesPlugin(),
    cloudflare({
      inspectorPort: 0,
      viteEnvironment: { name: "ssr" },
    }),
    tailwindcss(),
    tanstackStart({
      pages: [
        { path: "/" },
        { path: "/404", prerender: { outputPath: "/404.html" } },
      ],
      prerender: {
        autoStaticPathsDiscovery: false,
        crawlLinks: false,
        enabled: true,
      },
      server: { build: { inlineCss: true } },
    }),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    ...(sentryBuildEnabled
      ? sentryTanstackStart({
          authToken: sentryAuthToken,
          autoInstrument: { middleware: false },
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
  worker: {
    rolldownOptions: {
      output: {
        assetFileNames: "assets/immutable-[name]-[hash][extname]",
        entryFileNames: "assets/immutable-[name]-[hash].js",
      },
    },
  },
});
