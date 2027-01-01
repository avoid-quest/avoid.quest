import { afterEach } from "bun:test";

import {
  FakeAudioContext,
  FakeGainNode,
} from "../audio/routing/fake-audio-nodes";
import type { createModulationRuntime } from "./modulation-runtime";

class Context extends FakeAudioContext {
  readonly state = "running";
  readonly destination = new FakeGainNode(this);
  readonly audioWorklet = { addModule: () => Promise.resolve() };
  addEventListener() {
    /* This context stays running. */
  }
  removeEventListener() {
    /* No context state events are dispatched. */
  }
  close() {
    return Promise.resolve();
  }
}
export class TestModulationWorklet extends FakeGainNode {
  static current: TestModulationWorklet;
  readonly port = Object.assign(new EventTarget(), {
    close: () => undefined,
    postMessage: () => undefined,
    start: () => undefined,
  });
  constructor(context: Context) {
    super(context);
    TestModulationWorklet.current = this;
  }
  emit(values: Record<string, number>) {
    this.port.dispatchEvent(
      new MessageEvent("message", { data: { type: "values", values } })
    );
  }
}
const originalWorklet = globalThis.AudioWorkletNode;
const runtimes: ReturnType<typeof createModulationRuntime>[] = [];
/** What a patch plays in, for `getContext`. */
export function installModulationAudio(): () => Promise<AudioContext> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- a stand-in with only what a patch's modulation calls
  const context = new Context() as unknown as AudioContext;
  Object.defineProperty(globalThis, "AudioWorkletNode", {
    configurable: true,
    value: TestModulationWorklet,
    writable: true,
  });
  return () => Promise.resolve(context);
}
export function ownModulation(
  runtime: ReturnType<typeof createModulationRuntime>
) {
  runtimes.push(runtime);
}
afterEach(() => {
  for (const runtime of runtimes.splice(0)) {
    runtime.dispose();
  }
  globalThis.AudioWorkletNode = originalWorklet;
});
