import { captureError } from "@avoid.quest/error";

import { getBrowserStorage } from "./browser-storage";

type Tags = Record<string, string>;

/** For the `catch` of what somebody asked for and nobody waits for: tells Sentry that `operation` failed. */
export const reportFailureOf =
  (operation: string, tags?: Tags) =>
  (error: unknown): void => {
    captureError(error, { operation, surface: "ui", tags });
  };

export const reportLoadFailure = (error: unknown, feature: string): void => {
  captureError(error, {
    keepsWords: true,
    operation: "lazy-load",
    surface: "ui",
    tags: { feature },
  });
};

const release =
  typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "unreleased";

/** Notes that this browser has told `what`, and says whether it had already, in this release. */
function wasTold(what: string, toldHere: Set<string>): boolean {
  const key = `radio-app-told:${what}`;
  if (toldHere.has(key)) {
    return true;
  }
  toldHere.add(key);
  const areas = [
    getBrowserStorage("localStorage"),
    getBrowserStorage("sessionStorage"),
  ];
  for (const area of areas) {
    try {
      if (area?.getItem(key) === release) {
        return true;
      }
    } catch {
      // It can't be read, so the next one is asked.
    }
  }
  for (const area of areas) {
    if (!area) {
      continue;
    }
    try {
      area.setItem(key, release);
      break;
    } catch {
      // It is full, and the other one may have room.
    }
  }
  return false;
}

/** `reportFirstFailureOf` for one page, which remembers what it told where nothing can be saved. */
export function createFirstReports() {
  const toldHere = new Set<string>();
  return (operation: string, tags?: Tags) =>
    (error: unknown): void => {
      const what = [operation, ...Object.values(tags ?? {})].join(":");
      if (!wasTold(what, toldHere)) {
        reportFailureOf(operation, tags)(error);
      }
    };
}

/**
 * For what runs by itself, and so into the same failure again: at each start, or with each change.
 * A browser tells Sentry of it once in a release.
 */
export const reportFirstFailureOf = createFirstReports();
