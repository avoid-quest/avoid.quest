import { expect, test } from "bun:test";

import { standIn } from "@/lib/test-values";

import { getBrowserStorage, whyNotSaved } from "./browser-storage";

test("returns the scope's storage area", () => {
  const storage = standIn<Storage>({});
  expect(getBrowserStorage("sessionStorage", { sessionStorage: storage })).toBe(
    storage
  );
});

test("treats storage the browser blocks as none", () => {
  const scope = Object.defineProperty({}, "localStorage", {
    get: () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  });
  expect(getBrowserStorage("localStorage", scope)).toBeUndefined();
});

test("treats a missing area as none", () => {
  expect(getBrowserStorage("localStorage", {})).toBeUndefined();
});

test("says that storage is full, and otherwise what the app says", () => {
  const full = new DOMException("exceeded the quota", "QuotaExceededError");
  expect(whyNotSaved(full, "Couldn't save")).toBe(
    "This browser's storage is full"
  );
  expect(whyNotSaved(new Error("other"), "Couldn't save")).toBe(
    "Couldn't save"
  );
});
