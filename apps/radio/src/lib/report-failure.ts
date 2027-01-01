import { captureError } from "@avoid.quest/error";

import { getBrowserStorage } from "./browser-storage";

type Tags = Record<string, string>;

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
    } catch {}
  }
  for (const area of areas) {
    if (!area) {
      continue;
    }
    try {
      area.setItem(key, release);
      break;
    } catch {}
  }
  return false;
}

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

export const reportFirstFailureOf = createFirstReports();
