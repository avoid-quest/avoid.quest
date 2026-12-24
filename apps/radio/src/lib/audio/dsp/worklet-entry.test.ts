import { afterAll, beforeAll, expect, test } from "bun:test";

import { WorkletManager } from "@/lib/audio/playback/worklet-manager";

interface Processor {
  readonly port: { onmessage: ((event: { data: unknown }) => void) | null };
  readonly process: (
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>
  ) => boolean;
}

const names = ["AudioWorkletProcessor", "registerProcessor", "sampleRate"];
const before = names.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
);
const registered = new Map<string, new () => Processor>();

beforeAll(async () => {
  const worklet: Record<string, unknown> = {
    AudioWorkletProcessor: class {
      readonly port = { onmessage: null, postMessage: () => undefined };
    },
    registerProcessor: (name: string, processor: new () => Processor) =>
      registered.set(name, processor),
    sampleRate: 48_000,
  };
  for (const name of names) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: worklet[name],
    });
  }
  await import("./worklet-entry");
});

afterAll(() => {
  for (const [name, descriptor] of before) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("a worklet ends when its manager is done with it", () => {
  const Effects = registered.get("cacophony-processor");
  if (!Effects) {
    throw new Error("The worklet registered no effects");
  }
  const processor = new Effects();
  const goesOn = () =>
    processor.process([], [[new Float32Array(128), new Float32Array(128)]], {});
  expect(goesOn()).toBe(true);

  const manager = new WorkletManager({} as AudioContext, "/worklet.js");
  Object.assign(manager, {
    workletNode: {
      disconnect: () => undefined,
      port: {
        onmessage: null,
        postMessage: (data: unknown) => processor.port.onmessage?.({ data }),
      },
    },
  });
  manager.cleanup();
  // For as long as it says that it goes on, browsers call it, also when it is connected to nothing.
  expect(goesOn()).toBe(false);
});
