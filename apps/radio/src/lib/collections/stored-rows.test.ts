import { afterAll, afterEach, expect, spyOn, test } from "bun:test";

import * as errorSdk from "@avoid.quest/error";
import {
  createCollection,
  localStorageCollectionOptions,
} from "@tanstack/react-db";

import { createRowStorage } from "./stored-rows";

type Row = { id: number | string; name: string };

const getKey = (row: Row) => row.id;

function openCollection(saved: string, ...refused: string[]) {
  const refuse = new Set(refused);
  const stored = new Map([["rows", saved]]);
  const collection = createCollection(
    localStorageCollectionOptions({
      getKey,
      id: "rows",
      startSync: true,
      storage: createRowStorage(
        {
          getItem: (key) => stored.get(key) ?? null,
          removeItem: (key) => stored.delete(key),
          setItem: (key, value) => {
            if (refuse.has(key)) {
              throw new Error("Storage full");
            }
            stored.set(key, value);
          },
        },
        getKey
      ),
      storageEventApi: {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      storageKey: "rows",
    })
  );
  return { collection, refuse, stored };
}

const told = spyOn(errorSdk, "captureError").mockReturnValue(undefined);
afterEach(() => told.mockClear());
afterAll(() => told.mockRestore());

const row = (id: number | string) => ({
  data: { id, name: `Row ${id}` },
  versionKey: "v1",
});

test("rows filed the old way open and stay", async () => {
  const { collection, stored } = openCollection(
    JSON.stringify({ "7": row(7), "s:9": row(9), "s:a": row("a"), b: row("b") })
  );
  expect(new Set(collection.state.keys())).toEqual(new Set([7, 9, "a", "b"]));
  expect([...stored.keys()]).toEqual(["rows"]);

  await collection.insert({ id: "c", name: "New" }).when("settled");
  expect(Object.keys(JSON.parse(stored.get("rows") ?? "")).toSorted()).toEqual([
    "n:7",
    "n:9",
    "s:a",
    "s:b",
    "s:c",
  ]);
  expect(told).not.toHaveBeenCalled();
});

test.each(["{invalid", "null", "[1]", '"text"'])(
  "text that can't be read opens empty, with a backup: %p",
  async (saved) => {
    const { collection, stored } = openCollection(saved);
    expect(collection.state.size).toBe(0);
    expect(stored.get("rows:corrupt")).toBe(saved);

    await collection.insert({ id: "c", name: "New" }).when("settled");
    expect(Object.keys(JSON.parse(stored.get("rows") ?? ""))).toEqual(["s:c"]);
  }
);

test.each([
  null,
  7,
  { data: { id: "x", name: "No version" } },
  { data: { name: "No key" }, versionKey: "v1" },
  { data: null, versionKey: "v1" },
])(
  "good rows open beside a damaged one, with a backup: %p",
  async (damaged) => {
    const saved = JSON.stringify({
      "s:a": row("a"),
      "s:b": row("b"),
      "s:x": damaged,
    });
    const { collection, stored } = openCollection(saved);
    expect([...collection.state.keys()]).toEqual(["a", "b"]);
    expect(stored.get("rows:corrupt")).toBe(saved);

    await collection.insert({ id: "c", name: "New" }).when("settled");
    expect(Object.keys(JSON.parse(stored.get("rows") ?? ""))).toEqual([
      "s:a",
      "s:b",
      "s:c",
    ]);
  }
);

test("two rows with one key leave a backup of both", () => {
  const saved = JSON.stringify({ a: row("a"), "s:a": row("a") });
  const { collection, stored } = openCollection(saved);
  expect([...collection.state.keys()]).toEqual(["a"]);
  expect(stored.get("rows:corrupt")).toBe(saved);
});

test("a row that holds no object stays out, also where a key is made text", () => {
  const storage = createRowStorage(
    {
      getItem: () =>
        JSON.stringify({ "s:a": row("a"), "s:b": { ...row("b"), data: 5 } }),
      removeItem: () => undefined,
      setItem: () => undefined,
    },
    ({ id }: Row) => String(id)
  );
  expect(storage.getItem("rows")).toBe(JSON.stringify({ "s:a": row("a") }));
});

test("a repaired row is saved as it was until this page changes it", () => {
  const newer = { data: { id: "b", name: ["two", "names"] }, versionKey: "v1" };
  const stored = new Map([
    ["rows", JSON.stringify({ "s:a": row("a"), "s:b": newer })],
  ]);
  const storage = createRowStorage(
    {
      getItem: (key) => stored.get(key) ?? null,
      removeItem: (key) => stored.delete(key),
      setItem: (key, value) => stored.set(key, value),
    },
    getKey,
    {
      repair: (_row, key) => (key === "b" ? { id: "b", name: "?" } : undefined),
    }
  );
  const read = () => JSON.parse(storage.getItem("rows") ?? "");
  const repaired = { data: { id: "b", name: "?" }, versionKey: "v1" };
  expect(read()).toEqual({ "s:a": row("a"), "s:b": repaired });

  const changed = { ...row("a"), versionKey: "v2" };
  storage.setItem("rows", JSON.stringify({ ...read(), "s:a": changed }));
  expect(JSON.parse(stored.get("rows") ?? "")).toEqual({
    "s:a": changed,
    "s:b": newer,
  });
  expect(read()).toEqual({ "s:a": changed, "s:b": repaired });

  const own = { ...repaired, versionKey: "v2" };
  storage.setItem("rows", JSON.stringify({ "s:a": changed, "s:b": own }));
  expect(JSON.parse(stored.get("rows") ?? "")).toEqual({
    "s:a": changed,
    "s:b": own,
  });
});

test("each damage has one backup, however often Radio opens", () => {
  const stored = new Map<string, string>();
  const open = () =>
    createRowStorage(
      {
        getItem: (key) => stored.get(key) ?? null,
        removeItem: (key) => stored.delete(key),
        setItem: (key, value) => stored.set(key, value),
      },
      getKey
    ).getItem("rows");
  for (const damage of ["{first", "{second", "{third"]) {
    stored.set("rows", damage);
    open();
    open();
  }
  expect([...stored]).toEqual([
    ["rows", "{third"],
    ["rows:corrupt", "{first"],
    ["rows:corrupt:2", "{second"],
    ["rows:corrupt:3", "{third"],
  ]);
});

test("a backup makes room for the next one only if no row was lost", () => {
  const stored = new Map<string, string>();
  const open = (rows: string) => {
    stored.set("rows", rows);
    createRowStorage(
      {
        getItem: (key) => stored.get(key) ?? null,
        removeItem: (key) => stored.delete(key),
        setItem: (key, value) => stored.set(key, value),
      },
      getKey,
      {
        repair: (saved) =>
          JSON.stringify(saved).includes('"name":"')
            ? undefined
            : { id: "a", name: "?" },
      }
    ).getItem("rows");
  };
  const backups = () => [...stored.values()].slice(1);
  const damagedName = (name: number) =>
    JSON.stringify({ "s:a": { data: { id: "a", name }, versionKey: "v1" } });
  const lostRow = JSON.stringify({ "s:a": row("a"), "s:b": null });

  open(damagedName(1));
  open(damagedName(2));
  expect(backups()).toEqual([damagedName(2)]);
  open(lostRow);
  expect(backups()).toEqual([lostRow]);
  open(damagedName(3));
  open("{cut off");
  open(damagedName(4));
  expect(backups()).toEqual([lostRow, "{cut off", damagedName(4)]);
});

test("rows are saved for older releases, and read back as this one's", () => {
  const stored = new Map<string, string>();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    removeItem: (key: string) => stored.delete(key),
    setItem: (key: string, value: string) => stored.set(key, value),
  };
  const format = {
    read: (rows: unknown) =>
      JSON.parse(JSON.stringify(rows).replaceAll("Old", "New")),
    write: (key: string, value: unknown) => (key === "name" ? "Old" : value),
  };
  const rows = JSON.stringify({
    "s:a": { data: { id: "a", name: "New" }, versionKey: "v1" },
  });
  const open = createRowStorage(storage, getKey, format);
  open.setItem("rows", rows);
  expect(stored.get("rows")).toContain("Old");
  expect(open.getItem("rows")).toBe(rows);
  expect(createRowStorage(storage, getKey, format).getItem("rows")).toBe(rows);
});

test("damaged rows stay until they have a backup", async () => {
  const saved = JSON.stringify({ "s:a": row("a"), "s:x": null });
  const { collection, refuse, stored } = openCollection(saved, "rows:corrupt");
  const write = collection.insert({ id: "c", name: "New" }).when("settled");
  await expect(write).rejects.toThrow("Storage full");
  expect(stored.get("rows")).toBe(saved);

  refuse.clear();
  await collection.insert({ id: "c", name: "New" }).when("settled");
  expect(stored.get("rows:corrupt")).toBe(saved);
  expect(Object.keys(JSON.parse(stored.get("rows") ?? ""))).toEqual([
    "s:a",
    "s:c",
  ]);
});

test.each(["{invalid", "[1]", null])(
  "a store damaged or cleared during a visit keeps the rows of that visit: %p",
  async (text) => {
    const { collection, stored } = openCollection(
      JSON.stringify({ "s:a": row("a") })
    );
    if (text === null) {
      stored.delete("rows");
    } else {
      stored.set("rows", text);
    }
    await collection.insert({ id: "b", name: "New" }).when("settled");
    expect([...collection.state.keys()]).toEqual(["a", "b"]);
    expect(Object.keys(JSON.parse(stored.get("rows") ?? ""))).toEqual([
      "s:a",
      "s:b",
    ]);
  }
);

test("saving a row leaves the rows on screen the same objects", async () => {
  const { collection } = openCollection(
    JSON.stringify({ "s:a": row("a"), "s:b": row("b") })
  );
  const before = collection.state.get("a");
  await collection
    .update("b", (draft) => {
      draft.name = "Edited";
    })
    .when("settled");
  expect(collection.state.get("a")).toBe(before);
});
