import { afterEach, describe, expect, mock, test } from "bun:test";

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
  srcObject: unknown = null;
  volume = 0;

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

function setUpCue() {
  globalThis.Audio = FakeAudio as unknown as typeof Audio;
  const context = new FakeSpeakerContext();
  const adapter = createBrowserOutputAdapter();
  adapter.isSinkSelectionSupported = () => true;
  const graph = adapter.createGraph(context as unknown as AudioContext);
  return {
    context,
    headphoneGain: context.gains.at(-1),
    open: () => adapter.createCueSink(graph, "phones"),
  };
}

afterEach(() => {
  globalThis.Audio = pageAudio;
  FakeAudio.calls.length = 0;
  FakeAudio.failure = undefined;
});

describe("BrowserOutputAdapter", () => {
  test("headphones start as they are, and silence feeds them until they close", async () => {
    const { context, headphoneGain, open } = setUpCue();
    const sink = await open();
    const [silence] = context.constantSources;
    const [stream] = context.destinations;
    expect(FakeAudio.calls.splice(0)).toEqual(["phones", "play"]);
    expect(headphoneGain?.connections).toEqual(new Set([stream]));
    expect(silence?.connections).toEqual(new Set([stream]));
    expect(silence?.playing).toBe(true);

    sink.dispose();
    expect(silence?.playing).toBe(false);
    expect(headphoneGain?.connections.size).toBe(0);
  });

  test("headphones that can't play leave nothing playing", async () => {
    const { context, open } = setUpCue();
    FakeAudio.failure = new Error("Not allowed");
    await expect(open()).rejects.toThrow("Not allowed");
    expect(context.constantSources).toEqual([]);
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
