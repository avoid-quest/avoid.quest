import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  spyOn,
  test,
} from "bun:test";

import type { Insert } from "@avoid.quest/media/player";
import { Effect } from "effect";

import { createDefaultEffectConfig } from "@/lib/audio";
import { WorkletManager } from "@/lib/audio/playback/worklet-manager";
import { FakeSpeakerContext } from "@/lib/audio/routing/fake-audio-nodes";
import { acquireScopedSync } from "@/lib/effect-scope";

import { ownEffects } from "./own-effects";

const loading: PromiseWithResolvers<void>[] = [];
const init = spyOn(WorkletManager.prototype, "init");
const cleanup = spyOn(WorkletManager.prototype, "cleanup");
afterEach(() => {
  loading.length = 0;
});
afterAll(() => {
  init.mockRestore();
  cleanup.mockRestore();
});

const wish = (enabled: boolean): Parameters<Insert["set"]>[0] => ({
  effects: [{ ...createDefaultEffectConfig("maximizer", "one", 0), enabled }],
  tempo: 120,
  wet: 1,
});
/** An insert whose worklet takes until the test lets it come. */
const openInsert = (onChange: () => void = () => undefined) => {
  init.mockImplementation(() => {
    const load = Promise.withResolvers<void>();
    loading.push(load);
    return load.promise;
  });
  cleanup.mockImplementation(() => undefined);
  return acquireScopedSync(
    Effect.flatMap(
      ownEffects.open({
        context: new FakeSpeakerContext() as unknown as AudioContext,
        onChange,
        sound: () => undefined,
      } as unknown as Parameters<typeof ownEffects.open>[0]),
      ({ insert }) => insert
    )
  );
};
const come = async () => {
  loading[0]?.resolve();
  await loading[0]?.promise;
  await Promise.resolve();
};

test("a worklet that comes after its effects were turned off is let go", async () => {
  const { value: insert } = openInsert();
  insert.set(wish(true));
  expect(insert.status()).toBe("starting");
  insert.set(wish(false));
  cleanup.mockClear();
  await come();
  expect(cleanup).toHaveBeenCalledTimes(1);
  expect(insert.status()).toBe("off");
});

test("so is one that comes after the mode was left", async () => {
  const { release, value: insert } = openInsert();
  insert.set(wish(true));
  release();
  cleanup.mockClear();
  await come();
  expect(cleanup).toHaveBeenCalledTimes(1);
});

describe("one that can't load", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  const fail = async () => {
    loading.at(-1)?.reject(new Error("No such file"));
    await loading.at(-1)?.promise.catch(() => null);
    await Promise.resolve();
  };
  /** As the player does it: whatever changes, it says again what should play. */
  const openPlaying = () => {
    const told: string[] = [];
    const { release, value: insert } = openInsert(() => {
      told.push(insert.status());
      insert.set(wish(true));
    });
    insert.set(wish(true));
    return { insert, release, told };
  };

  test("is asked for again after a while, and says nothing until it is there", async () => {
    const { insert, release, told } = openPlaying();
    await fail();
    expect(insert.status()).toBe("failed");
    // Longer each time, whatever failed before these effects.
    for (const [tries, seconds] of [2, 4, 8, 16, 32, 60, 60].entries()) {
      jest.advanceTimersByTime(seconds * 1000 - 1);
      expect(loading).toHaveLength(tries + 1);
      jest.advanceTimersByTime(1);
      expect(loading).toHaveLength(tries + 2);
      await fail();
    }
    expect(told).toEqual(["starting", "failed"]);
    // Browsers never ask again for an address that failed.
    const addresses = init.mock.contexts.map(
      (manager) => (manager as { processorUrl: string }).processorUrl
    );
    expect(new Set(addresses.slice(-3)).size).toBe(3);
    release();
  });

  test("is asked for at once when its effects are turned off and on", async () => {
    const { value: insert } = openInsert();
    insert.set(wish(true));
    await fail();
    insert.set(wish(false));
    expect(insert.status()).toBe("off");
    insert.set(wish(true));
    expect(insert.status()).toBe("starting");
    expect(loading).toHaveLength(2);
    jest.advanceTimersByTime(60_000);
    expect(loading).toHaveLength(2);
    await fail();
    jest.advanceTimersByTime(2000);
    expect(loading).toHaveLength(3);
  });

  test("isn't asked for once the mode was left", async () => {
    const { release } = openPlaying();
    await fail();
    release();
    jest.advanceTimersByTime(60_000);
    expect(loading).toHaveLength(1);
  });
});
