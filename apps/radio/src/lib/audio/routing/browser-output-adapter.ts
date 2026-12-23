import { clampOutputDelayMs } from "@avoid.quest/audio/routing";

import type {
  OutputBrowserAdapter,
  OutputBrowserGraph,
  OutputCueSink,
} from "../../output-routing.js";
import { getAudioContext } from "../playback/audio-context.js";
import {
  isSinkIdSupported,
  safeDisconnect,
  safeDisconnectFrom,
} from "../utils.js";
import { keepSpeed } from "./stream-speaker.js";

const MAX_OUTPUT_DELAY_SECONDS = 0.5;
const DELAY_RAMP_TIME_CONSTANT_S = 0.02;

class BrowserOutputGraph implements OutputBrowserGraph {
  readonly context: AudioContext;
  readonly cueDelay: DelayNode;
  readonly cueInput: GainNode;
  readonly headphoneGain: GainNode;
  readonly mainDelay: DelayNode;
  readonly mainMeterTap: AudioNode;

  constructor(context: AudioContext) {
    this.context = context;
    this.mainDelay = context.createDelay(MAX_OUTPUT_DELAY_SECONDS);
    this.mainMeterTap = context.createGain();
    this.cueInput = context.createGain();
    this.cueDelay = context.createDelay(MAX_OUTPUT_DELAY_SECONDS);
    this.headphoneGain = context.createGain();
    this.mainDelay.connect(context.destination);
    this.cueInput.connect(this.cueDelay);
    this.cueDelay.connect(this.headphoneGain);
  }

  connectCue(source: AudioNode): void {
    source.connect(this.cueInput);
  }

  connectMain(source: AudioNode, realtime = false): void {
    source.connect(this.mainMeterTap);
    source.connect(realtime ? this.context.destination : this.mainDelay);
  }

  disconnectCue(source: AudioNode): void {
    safeDisconnectFrom(source, this.cueInput, "OutputRouting.disconnectCue");
  }

  disconnectMain(source: AudioNode): void {
    safeDisconnectFrom(
      source,
      this.mainMeterTap,
      "OutputRouting.disconnectMainMeter"
    );
    safeDisconnectFrom(source, this.mainDelay, "OutputRouting.disconnectMain");
    safeDisconnectFrom(
      source,
      this.context.destination,
      "OutputRouting.disconnectMainRealtime"
    );
  }

  dispose(): void {
    safeDisconnect(this.mainMeterTap, "OutputRouting.cleanup");
    safeDisconnect(this.mainDelay, "OutputRouting.cleanup");
    safeDisconnect(this.cueInput, "OutputRouting.cleanup");
    safeDisconnect(this.cueDelay, "OutputRouting.cleanup");
    safeDisconnect(this.headphoneGain, "OutputRouting.cleanup");
  }

  setCueDelay(delayMs: number): void {
    this.cueDelay.delayTime.setTargetAtTime(
      clampOutputDelayMs(delayMs) / 1000,
      this.context.currentTime,
      DELAY_RAMP_TIME_CONSTANT_S
    );
  }

  setHeadphoneVolume(volume: number): void {
    this.headphoneGain.gain.setTargetAtTime(
      volume,
      this.context.currentTime,
      DELAY_RAMP_TIME_CONSTANT_S
    );
  }

  setMainDelay(delayMs: number): void {
    this.mainDelay.delayTime.setTargetAtTime(
      clampOutputDelayMs(delayMs) / 1000,
      this.context.currentTime,
      DELAY_RAMP_TIME_CONSTANT_S
    );
  }
}

class BrowserCueSink implements OutputCueSink {
  readonly deviceId: string;
  private state: "active" | "disposed" = "active";
  private readonly destination: MediaStreamAudioDestinationNode;
  private readonly element: HTMLAudioElement;
  private readonly graph: BrowserOutputGraph;
  private release: (() => void) | undefined;

  constructor(
    deviceId: string,
    graph: BrowserOutputGraph,
    destination: MediaStreamAudioDestinationNode,
    element: HTMLAudioElement
  ) {
    this.deviceId = deviceId;
    this.graph = graph;
    this.destination = destination;
    this.element = element;
  }

  async play(): Promise<void> {
    await this.element.setSinkId(this.deviceId);
    await this.element.play();
    this.release = keepSpeed(this.destination, this.element);
  }

  dispose(): void {
    if (this.state === "disposed") {
      return;
    }
    this.state = "disposed";
    this.release?.();
    safeDisconnectFrom(
      this.graph.headphoneGain,
      this.destination,
      "OutputRouting.cleanupCue"
    );
    this.element.pause();
    this.element.srcObject = null;
  }
}

class BrowserOutputAdapter implements OutputBrowserAdapter {
  async createCueSink(
    graph: OutputBrowserGraph,
    deviceId: string
  ): Promise<OutputCueSink> {
    if (!(graph instanceof BrowserOutputGraph)) {
      throw new Error("CUE output requires a browser output graph");
    }
    if (!this.isSinkSelectionSupported()) {
      throw new Error("Output device selection is not supported");
    }

    const destination = graph.context.createMediaStreamDestination();
    const element = new Audio();
    const sink = new BrowserCueSink(deviceId, graph, destination, element);
    graph.headphoneGain.connect(destination);
    element.srcObject = destination.stream;
    element.volume = 1;

    try {
      await sink.play();
      return sink;
    } catch (error) {
      sink.dispose();
      throw error;
    }
  }

  createGraph(context: AudioContext): OutputBrowserGraph {
    return new BrowserOutputGraph(context);
  }

  getContext(): AudioContext {
    return getAudioContext();
  }

  isSinkSelectionSupported(): boolean {
    return isSinkIdSupported();
  }

  async setMainSink(context: AudioContext, deviceId: string): Promise<void> {
    if (!this.isSinkSelectionSupported()) {
      if (deviceId === "default") {
        return;
      }
      throw new Error("Output device selection is not supported");
    }
    await context.setSinkId(deviceId);
  }
}

export function createBrowserOutputAdapter(): OutputBrowserAdapter {
  return new BrowserOutputAdapter();
}
