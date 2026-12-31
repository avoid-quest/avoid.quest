/**
 * Recording Web Audio fakes for tests: enough of AudioContext, GainNode,
 * DelayNode and AudioParam to follow connections and every scheduled change.
 */

export type ParamEvent =
  | { type: "cancel"; time: number }
  | { type: "set"; time: number; value: number }
  | { type: "target"; time: number; timeConstant: number; value: number }
  | { type: "linear"; time: number; value: number };

export class FakeAudioParam {
  readonly events: ParamEvent[] = [];
  value: number;

  constructor(value: number) {
    this.value = value;
  }

  cancelScheduledValues(time: number): void {
    this.events.push({ time, type: "cancel" });
  }

  linearRampToValueAtTime(value: number, time: number): void {
    this.events.push({ time, type: "linear", value });
  }

  setTargetAtTime(value: number, time: number, timeConstant: number): void {
    this.events.push({ time, timeConstant, type: "target", value });
  }

  setValueAtTime(value: number, time: number): void {
    this.value = value;
    this.events.push({ time, type: "set", value });
  }
}

export class FakeGainNode extends EventTarget {
  readonly connections = new Set<unknown>();
  readonly context: FakeAudioContext;
  readonly gain: FakeAudioParam;

  constructor(context: FakeAudioContext, value = 1) {
    super();
    this.context = context;
    this.gain = new FakeAudioParam(value);
  }

  connect(destination: unknown): unknown {
    this.connections.add(destination);
    return destination;
  }

  disconnect(destination?: unknown): void {
    if (destination === undefined) {
      this.connections.clear();
      return;
    }
    this.connections.delete(destination);
  }
}

/** A DelayNode: its delay time. */
export class FakeDelayNode extends FakeGainNode {
  readonly delayTime = new FakeAudioParam(0);
}

export class FakeAudioContext {
  currentTime = 0;
  readonly sampleRate = 48_000;
  readonly gains: FakeGainNode[] = [];
  readonly delays: FakeDelayNode[] = [];

  createDelay(): DelayNode {
    const node = new FakeDelayNode(this);
    this.delays.push(node);
    // oxlint-disable-next-line typescript/consistent-type-assertions -- a stand-in with only what Radio sets on it
    return node as unknown as DelayNode;
  }

  createGain(): GainNode {
    const gain = new FakeGainNode(this);
    this.gains.push(gain);
    // oxlint-disable-next-line typescript/consistent-type-assertions -- a stand-in with only what Radio sets on it
    return gain as unknown as GainNode;
  }
}
