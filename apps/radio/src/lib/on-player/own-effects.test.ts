import { afterAll, afterEach, expect, spyOn, test } from "bun:test";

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
const openInsert = () => {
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
        onChange: () => undefined,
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
