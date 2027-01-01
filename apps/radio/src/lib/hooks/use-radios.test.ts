import {
  afterEach,
  beforeEach,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";

import { toast } from "sonner";

import { radiosCollection } from "@/lib/collections/radios";

import { inOrder, reorderRadios } from "./use-radios";

async function clearRadios() {
  await radiosCollection.stateWhenReady();
  const ids = [...radiosCollection.state.keys()];
  if (ids.length > 0) {
    await radiosCollection.delete(ids).when("settled");
  }
}

beforeEach(async () => {
  await clearRadios();
  jest.useFakeTimers();
});
afterEach(async () => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  mock.restore();
  await clearRadios();
});

async function seedRadios() {
  await radiosCollection
    .insert(
      [0, 1, 2].map((order) => ({
        enabled: true,
        id: `reorder-${order}`,
        isSystem: false,
        name: `Station ${order}`,
        order,
        streamUrl: `https://example.com/${order}`,
      }))
    )
    .when("settled");
}

test("the reorder action persists all changed stations together", async () => {
  await seedRadios();
  const { acceptMutations } = radiosCollection.utils;
  const written: number[] = [];
  const accept = spyOn(
    radiosCollection.utils,
    "acceptMutations"
  ).mockImplementation((pending) => {
    written.push(pending.mutations.length);
    // TanStack DB takes rows only through the collection's own function.
    accept.mockRestore();
    return acceptMutations(pending);
  });
  reorderRadios(["reorder-2", "reorder-1", "reorder-0"]);
  await jest.advanceTimersByTimeAsync(0);
  expect(written).toEqual([2]);
  expect(radiosCollection.state.get("reorder-0")?.order).toBe(2);
  expect(radiosCollection.state.get("reorder-1")?.order).toBe(1);
  expect(radiosCollection.state.get("reorder-2")?.order).toBe(0);
});

test("stations saved long ago, with a number as their id, stand among the others", () => {
  const saved = [2, "abc", 10].map((id) =>
    Object.assign(
      {
        enabled: true,
        id: "",
        isSystem: false,
        name: "Old one",
        order: 0,
        streamUrl: "https://example.com/old",
      },
      { id }
    )
  );
  const ids = (rows: typeof saved) =>
    inOrder(rows)
      .map(({ id }) => id)
      .join();
  expect(ids(saved)).toBe("10,2,abc");
  expect(ids(saved.toReversed())).toBe("10,2,abc");
});

const FULL = new DOMException("exceeded the quota", "QuotaExceededError");

test.each([
  [new Error("other"), "Couldn't reorder stations"],
  [FULL, "This browser's storage is full"],
])(
  "the reorder action rolls the order back after %s",
  async (failure, said) => {
    await seedRadios();
    const errorToast = spyOn(toast, "error").mockImplementation(
      () => "toast-id"
    );
    spyOn(radiosCollection.utils, "acceptMutations").mockImplementation(() => {
      throw failure;
    });
    reorderRadios(["reorder-2", "reorder-1", "reorder-0"]);
    await jest.advanceTimersByTimeAsync(0);
    expect(errorToast).toHaveBeenCalledWith(said);
    expect(radiosCollection.state.get("reorder-0")?.order).toBe(0);
    expect(radiosCollection.state.get("reorder-2")?.order).toBe(2);
  }
);
