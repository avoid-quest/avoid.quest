import { expect, mock, test } from "bun:test";

import type { MixEffect } from "@avoid.quest/media/player";
import { Effect, Exit, Scope } from "effect";

import { createDefaultEffectConfig } from "@/lib/audio/dsp/effects/registry";
import {
  OfflineGraph,
  residualDb,
  testProgram,
} from "@/lib/audio/routing/offline-graph";
import type { OfflineNode } from "@/lib/audio/routing/offline-graph";
import type { SplitEffect } from "@/lib/audio/routing/split-stage";

import { onPlayer } from "./current";
import { nodeEffects } from "./node-effects";
import type { CableEffect, SplitEffectPart } from "./node-effects";

const FRAMES = 9600;
/** Checked over the last 100 ms, once the filters have settled. */
const TAIL = 4800;

const open = async (effect: MixEffect) => {
  const graph = new OfflineGraph();
  const input = testProgram(FRAMES);
  const scope = Scope.makeUnsafe();
  const onChange = mock(() => undefined);
  const { insert } = await Effect.runPromise(
    nodeEffects
      .open({
        context: graph as unknown as AudioContext,
        onChange,
        onError: () => undefined,
        sound: () => undefined,
      })
      .pipe(Scope.provide(scope))
  );
  const made = await Effect.runPromise(insert.pipe(Scope.provide(scope)));
  expect(made.status()).toBe("off");
  graph.createSource(...input).connect(made.input as unknown as OfflineNode);
  const set = (next: MixEffect) =>
    made.set({ effects: [next], tempo: 120, wet: 1 });
  set(effect);
  return {
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
    input,
    onChange,
    render: () => graph.render(made.output as unknown as OfflineNode, FRAMES),
    set,
    status: made.status,
  };
};
const cable = (left: number, right: number): CableEffect => ({
  enabled: true,
  id: "cable",
  left,
  right,
  type: "nodeCable",
});
const part = (type: SplitEffect["type"], port: number): SplitEffectPart => ({
  enabled: true,
  id: "part",
  port,
  split: {
    ...createDefaultEffectConfig(type, "split", 0),
    enabled: true,
  } as SplitEffect,
  type: "nodeSplit",
});
const scaled = (signal: Float32Array, by: number) =>
  signal.map((sample) => sample * by);

test("a cable has a gain for each side, which can move", async () => {
  const { input, onChange, render, set, status } = await open(cable(0.25, 0));
  const [left, right] = input;
  expect(
    residualDb(render(), [scaled(left, 0.25), scaled(right, 0)], TAIL)
  ).toBeLessThan(-90);
  // It is there at once, as nobody should hear the plain sound first.
  expect(status()).toBe("running");
  expect(onChange).toHaveBeenCalledTimes(1);
  set(cable(0.5, 10));
  expect(
    residualDb(render(), [scaled(left, 0.5), scaled(right, 10)], TAIL)
  ).toBeLessThan(-90);
  expect(onChange).toHaveBeenCalledTimes(1);
});

test("a port of a Split has its part of the sound, and nothing once it is closed", async () => {
  const { close, input, render, set } = await open(part("stereoSplit", 1));
  const [left, right] = input;
  const silence = scaled(left, 0);
  expect(residualDb(render(), [silence, right], TAIL)).toBeLessThan(-90);
  set(part("stereoSplit", 1));
  expect(residualDb(render(), [silence, right], TAIL)).toBeLessThan(-90);
  await close();
  expect(Math.max(...render().flatMap((side) => [...side]))).toBe(0);
});

test("knows its own effects only", () => {
  expect(nodeEffects.controls(cable(1, 1))).toEqual({});
  expect(nodeEffects.controls(part("fxComposite", 0))).toEqual({});
  const other = { enabled: true, id: "e", type: "delay" };
  expect(nodeEffects.controls(other)).toBeUndefined();
});

test("Node mode brings them to the player, which has none before", async () => {
  const { createNodeEngine, nodeEffects: known } = onPlayer;
  onPlayer.nodeEffects = undefined;
  try {
    await import(`./node.ts?${crypto.randomUUID()}`);
    expect(onPlayer).toHaveProperty("nodeEffects", nodeEffects);
  } finally {
    onPlayer.createNodeEngine = createNodeEngine;
    onPlayer.nodeEffects = known;
  }
});
