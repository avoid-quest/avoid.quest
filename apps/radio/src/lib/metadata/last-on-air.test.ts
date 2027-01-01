import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";

import { recordOf } from "@/lib/test-values";

import type { RadioNowPlaying } from "./types";

const A = "https://radio.example/a";
const B = "https://radio.example/b";
const rows = new Map<string, string>();
const storage = {
  getItem: (key: string) => rows.get(key) ?? null,
  setItem: (key: string, value: string) => rows.set(key, value),
};
const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
let visits = 0;
/** A page that opens now, with what the last one left. */
const open = (): Promise<typeof import("./last-on-air")> => {
  visits += 1;
  return import(`./last-on-air.ts?visit=${visits}`);
};
const show = (more: Partial<RadioNowPlaying>): RadioNowPlaying => ({
  artworkUrl: null,
  expiresAt: 1,
  isLive: true,
  rawTitle: null,
  sampledAt: 0,
  source: "icy",
  stationDescription: null,
  stationName: null,
  streamUrl: A,
  title: "Night",
  ...more,
});

beforeEach(() => {
  rows.clear();
  setSystemTime(1000);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
});
afterEach(() => {
  setSystemTime();
  if (before) {
    Object.defineProperty(globalThis, "localStorage", before);
  } else {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("the next visit has what was on, until it ends", async () => {
  const first = await open();
  first.keepOnAir(A, show({ description: "Long", endsAt: 2000 }));
  const next = await open();
  expect(next.lastOnAir(A)).toMatchObject({ endsAt: 2000, title: "Night" });
  expect(next.lastOnAir(A)).not.toHaveProperty("description");
  setSystemTime(2000);
  expect(next.lastOnAir(A)).toBeUndefined();
});

test("has the line and the picture that a row shows", async () => {
  const { keepOnAir, LAST_ON_AIR_KEY } = await open();
  const images = [1600, 200, 60].map((width) => ({ url: `${width}`, width }));
  keepOnAir(A, show({ artist: "Jack", endsAt: 2000, images }));
  expect(JSON.parse(rows.get(LAST_ON_AIR_KEY) ?? "")).toMatchObject({
    [A]: { line: "Night · Jack", picture: "200" },
  });
});

test("a row takes no picture of a size that nobody knows", async () => {
  const { rowPictureOf } = await open();
  expect(rowPictureOf({ images: [{ url: "original" }] })).toBeUndefined();
  expect(rowPictureOf(null)).toBeUndefined();
});

test("keeps nothing that doesn't say when it ends, and drops what is over", async () => {
  const { keepOnAir, LAST_ON_AIR_KEY } = await open();
  keepOnAir(A, show({}));
  expect(rows.get(LAST_ON_AIR_KEY)).toBe("{}");
  keepOnAir(A, show({ endsAt: 2000 }));
  setSystemTime(3000);
  keepOnAir(B, show({ endsAt: 4000 }));
  expect(Object.keys(recordOf(rows.get(LAST_ON_AIR_KEY)))).toEqual([B]);
});

test("a damaged show is left out, and the others stay", async () => {
  const first = await open();
  first.keepOnAir(A, show({ endsAt: 2000 }));
  first.keepOnAir(B, show({ endsAt: 2000 }));
  const stored = rows.get("radio-last-on-air") ?? "";
  rows.set(
    "radio-last-on-air",
    stored.replace('"title":"Night"', '"title":{}')
  );
  const next = await open();
  expect(next.lastOnAir(A)).toBeUndefined();
  expect(next.lastOnAir(B)?.title).toBe("Night");
});

test.each(["{", "null", "[]"])("begins anew after %s", async (text) => {
  rows.set("radio-last-on-air", text);
  const { keepOnAir, lastOnAir } = await open();
  expect(lastOnAir(A)).toBeUndefined();
  keepOnAir(A, show({ endsAt: 2000 }));
  expect(lastOnAir(A)?.title).toBe("Night");
});
