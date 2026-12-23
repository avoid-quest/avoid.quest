import { afterEach, describe, expect, jest, mock, test } from "bun:test";

import { createBrowserOutputAdapter } from "./browser-output-adapter";
import { FakeSpeakerContext } from "./fake-audio-nodes";

class FakeAudioNode {
  readonly connections = new Set<AudioNode>();
  readonly context: AudioContext;

  constructor(context: AudioContext) {
    this.context = context;
  }

  connect(destination: AudioNode): AudioNode {
    this.connections.add(destination);
    return destination;
  }

  disconnect(destination?: AudioNode): void {
    if (destination) {
      this.connections.delete(destination);
      return;
    }
    this.connections.clear();
  }
}

class FakeDelayNode extends FakeAudioNode {
  readonly delayTime = {
    setTargetAtTime: () => undefined,
  };
}

class FakeGainNode extends FakeAudioNode {
  readonly gain = {
    setTargetAtTime: () => undefined,
  };
}

class FakeAudioContext {
  readonly currentTime = 0;
  readonly delays: FakeDelayNode[] = [];
  readonly destination: AudioDestinationNode;
  readonly gains: FakeGainNode[] = [];

  constructor() {
    this.destination = new FakeAudioNode(
      this as unknown as AudioContext
    ) as unknown as AudioDestinationNode;
  }

  createDelay(): DelayNode {
    const delay = new FakeDelayNode(this as unknown as AudioContext);
    this.delays.push(delay);
    return delay as unknown as DelayNode;
  }

  createGain(): GainNode {
    const gain = new FakeGainNode(this as unknown as AudioContext);
    this.gains.push(gain);
    return gain as unknown as GainNode;
  }
}

const createSource = (context: AudioContext): FakeAudioNode =>
  new FakeAudioNode(context);

/** An `<audio>` that notes what is asked of it. */
class FakeAudio {
  static readonly calls: string[] = [];
  static failure: Error | undefined;
  volume = 0;
  private stream: unknown = null;

  get srcObject(): unknown {
    return this.stream;
  }

  set srcObject(stream: unknown) {
    this.stream = stream;
    FakeAudio.calls.push(stream === null ? "no stream" : "stream");
  }

  pause(): void {
    FakeAudio.calls.push("pause");
  }

  play = mock(() => {
    FakeAudio.calls.push("play");
    return FakeAudio.failure
      ? Promise.reject(FakeAudio.failure)
      : Promise.resolve();
  });

  setSinkId(id: string): Promise<void> {
    FakeAudio.calls.push(id);
    return Promise.resolve();
  }
}

const pageAudio = globalThis.Audio;
const pageDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

/** Each test has its own: an unplug is remembered for whoever opens them next. */
let pairs = 0;

function setUpCue() {
  pairs += 1;
  const phones = `phones-${pairs}`;
  globalThis.Audio = FakeAudio as unknown as typeof Audio;
  const listeners = new Set<() => void>();
  let ids = ["default", phones];
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      addEventListener: (_type: string, listener: () => void) =>
        listeners.add(listener),
      enumerateDevices: () =>
        Promise.resolve(
          ids.map((deviceId) => ({ deviceId, kind: "audiooutput" }))
        ),
      removeEventListener: (_type: string, listener: () => void) =>
        listeners.delete(listener),
    },
  });
  const told: boolean[] = [];
  const context = new FakeSpeakerContext();
  const adapter = createBrowserOutputAdapter();
  adapter.isSinkSelectionSupported = () => true;
  const graph = adapter.createGraph(context as unknown as AudioContext);
  return {
    context,
    headphoneGain: context.gains.at(-1),
    listeners,
    /** The browser lists these speakers from now on. */
    listed: async (...next: string[]) => {
      ids = next;
      for (const listener of listeners) {
        listener();
      }
      await settle();
    },
    open: () =>
      adapter.createCueSink(graph, phones, (unplugged) => {
        told.push(unplugged);
      }),
    phones,
    told,
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

afterEach(() => {
  globalThis.Audio = pageAudio;
  if (pageDevices) {
    Object.defineProperty(navigator, "mediaDevices", pageDevices);
  } else {
    Reflect.deleteProperty(navigator, "mediaDevices");
  }
  jest.useRealTimers();
  FakeAudio.calls.length = 0;
  FakeAudio.failure = undefined;
});

describe("BrowserOutputAdapter", () => {
  test("headphones start as they are, and silence feeds them until they close", async () => {
    const { context, headphoneGain, open, phones } = setUpCue();
    const sink = await open();
    const [silence] = context.constantSources;
    const [stream] = context.destinations;
    expect(FakeAudio.calls.splice(0)).toEqual(["stream", phones, "play"]);
    expect(headphoneGain?.connections).toEqual(new Set([stream]));
    expect(silence?.connections).toEqual(new Set([stream]));
    expect(silence?.playing).toBe(true);

    sink.dispose();
    expect(silence?.playing).toBe(false);
    expect(headphoneGain?.connections.size).toBe(0);
  });

  test("unplugged headphones fall silent at once, and play again once they are back", async () => {
    jest.useFakeTimers();
    const { context, listed, listeners, open, phones, told } = setUpCue();
    const sink = await open();
    FakeAudio.calls.length = 0;
    await listed("default", phones, "desk");
    expect(FakeAudio.calls).toEqual([]);

    await listed("default");
    await listed("default", "desk");
    expect(FakeAudio.calls.splice(0, 2)).toEqual(["no stream", "pause"]);
    expect(told).toEqual([true]);
    expect(context.constantSources.map(({ playing }) => playing)).toEqual([
      false,
    ]);
    FakeAudio.calls.length = 0;

    // Chromium would play it on another speaker if it came back sooner.
    await listed("default", phones);
    await listed("default", phones, "desk");
    jest.advanceTimersByTime(5999);
    await settle();
    expect(FakeAudio.calls).toEqual([]);
    jest.advanceTimersByTime(1);
    await settle();
    expect(FakeAudio.calls.splice(0)).toEqual(["stream", phones, "play"]);
    expect(told).toEqual([true, false]);
    expect(context.constantSources.at(-1)?.playing).toBe(true);

    sink.dispose();
    expect(listeners.size).toBe(0);
    expect(told).toEqual([true, false]);
  });

  test("headphones that go again, or are let go, while they come back stay silent", async () => {
    jest.useFakeTimers();
    const { listed, open, phones, told } = setUpCue();
    const sink = await open();
    await listed("default");
    await listed("default", phones);
    await listed("default");
    FakeAudio.calls.length = 0;
    jest.advanceTimersByTime(6000);
    await settle();
    expect(FakeAudio.calls).toEqual([]);
    expect(told).toEqual([true]);

    await listed("default", phones);
    sink.dispose();
    FakeAudio.calls.length = 0;
    jest.advanceTimersByTime(6000);
    await settle();
    expect(FakeAudio.calls).toEqual([]);
    expect(told).toEqual([true, false]);
  });

  test("headphones that fail to come back are tried again at the next change", async () => {
    jest.useFakeTimers();
    const { listed, open, phones, told } = setUpCue();
    await open();
    await listed("default");
    jest.advanceTimersByTime(6000);
    FakeAudio.failure = new Error("Not ready");
    await listed("default", phones);
    expect(told).toEqual([true]);
    FakeAudio.failure = undefined;
    await listed("default", phones, "desk");
    expect(told).toEqual([true, false]);
  });

  test("headphones chosen anew right after an unplug wait too", async () => {
    jest.useFakeTimers();
    const { listed, open, phones } = setUpCue();
    const sink = await open();
    await listed("default");
    sink.dispose();
    FakeAudio.calls.length = 0;
    const opening = open();
    jest.advanceTimersByTime(5999);
    await settle();
    expect(FakeAudio.calls).toEqual([]);
    jest.advanceTimersByTime(1);
    await opening;
    expect(FakeAudio.calls).toEqual(["stream", phones, "play"]);
  });

  test("headphones that are let go while unplugged leave no message", async () => {
    const { listed, open, told } = setUpCue();
    const sink = await open();
    await listed("default");
    sink.dispose();
    expect(told).toEqual([true, false]);
  });

  test("headphones that are let go while the list is read leave no message", async () => {
    const { listed, open, told } = setUpCue();
    const sink = await open();
    const reading = listed("default");
    sink.dispose();
    await reading;
    expect(told).toEqual([]);
  });

  test("a list without ids, as without microphone permission, unplugs nothing", async () => {
    const { listed, open, told } = setUpCue();
    await open();
    await listed("", "");
    expect(told).toEqual([]);
  });

  test("headphones that can't play leave nothing playing", async () => {
    const { context, listeners, open } = setUpCue();
    FakeAudio.failure = new Error("Not allowed");
    await expect(open()).rejects.toThrow("Not allowed");
    expect(context.constantSources).toEqual([]);
    expect(listeners.size).toBe(0);
  });

  test("feeds delayed and realtime routes into one silent master meter tap", () => {
    const context = new FakeAudioContext();
    const graph = createBrowserOutputAdapter().createGraph(
      context as unknown as AudioContext
    );
    const delayedSource = createSource(graph.context);
    const realtimeSource = createSource(graph.context);
    const meter = createSource(graph.context);
    const mainDelay = context.delays[0] as unknown as AudioNode;

    graph.mainMeterTap.connect(meter as unknown as AudioNode);
    graph.connectMain(delayedSource as unknown as AudioNode);
    graph.connectMain(realtimeSource as unknown as AudioNode, true);

    expect(delayedSource.connections).toEqual(
      new Set([graph.mainMeterTap, mainDelay])
    );
    expect(realtimeSource.connections).toEqual(
      new Set([graph.mainMeterTap, context.destination])
    );
    expect(
      (graph.mainMeterTap as unknown as FakeAudioNode).connections
    ).toEqual(new Set([meter as unknown as AudioNode]));

    graph.disconnectMain(delayedSource as unknown as AudioNode);
    graph.disconnectMain(realtimeSource as unknown as AudioNode);
    expect(delayedSource.connections).toEqual(new Set());
    expect(realtimeSource.connections).toEqual(new Set());
  });
});
