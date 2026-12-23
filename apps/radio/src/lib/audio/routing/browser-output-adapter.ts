import { clampOutputDelayMs } from "@avoid.quest/media/routing";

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
import { listOutputDeviceIds, watchDevices } from "./node-device-sinks.js";
import { keepSpeed } from "./stream-speaker.js";

const MAX_OUTPUT_DELAY_SECONDS = 0.5;
const DELAY_RAMP_TIME_CONSTANT_S = 0.02;
/**
 * For 5 seconds after a speaker closes, Chromium plays its next sound through
 * the same system stream. Once unplugged, that is on another speaker.
 */
const STREAM_KEPT_MS = 6000;
/** When each speaker was unplugged, for whoever opens it next. */
const unpluggedAt = new Map<string, number>();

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
  private readonly onUnplugged: (unplugged: boolean) => void;
  private readonly unwatch: () => void;
  /** Bumped when it falls silent, so what still opens then is ignored. */
  private generation = 0;
  private release: (() => void) | undefined;
  private unplugged = false;

  constructor(
    deviceId: string,
    graph: BrowserOutputGraph,
    destination: MediaStreamAudioDestinationNode,
    element: HTMLAudioElement,
    onUnplugged: (unplugged: boolean) => void
  ) {
    this.deviceId = deviceId;
    this.graph = graph;
    this.destination = destination;
    this.element = element;
    this.onUnplugged = onUnplugged;
    this.unwatch = watchDevices(() => {
      this.followDevice().catch(() => undefined);
    });
  }

  /** Whether it plays: not if it fell silent, or was asked again, meanwhile. */
  async play(): Promise<boolean> {
    const { deviceId, element } = this;
    this.generation += 1;
    const { generation } = this;
    const waitMs =
      (unpluggedAt.get(deviceId) ?? 0) + STREAM_KEPT_MS - Date.now();
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    if (this.generation === generation) {
      element.srcObject = this.destination.stream;
      await element.setSinkId(deviceId);
    }
    if (this.generation === generation) {
      await element.play();
    }
    if (this.generation !== generation) {
      return false;
    }
    this.release = keepSpeed(this.destination, element);
    return true;
  }

  /**
   * Silent while the headphones are unplugged, as the system would play the
   * cue on the main speakers. Once they are back, it plays on them again.
   */
  private async followDevice(): Promise<void> {
    const ids = (await listOutputDeviceIds()).filter(Boolean);
    // Without microphone permission the list has no ids: nothing to judge by.
    if (this.state === "disposed" || ids.length === 0) {
      return;
    }
    if (!ids.includes(this.deviceId)) {
      unpluggedAt.set(this.deviceId, Date.now());
      this.silence();
      this.tell(true);
    } else if (this.unplugged && (await this.play())) {
      this.tell(false);
    }
  }

  private tell(unplugged: boolean): void {
    if (unplugged !== this.unplugged) {
      this.unplugged = unplugged;
      this.onUnplugged(unplugged);
    }
  }

  private silence(): void {
    this.generation += 1;
    this.release?.();
    this.release = undefined;
    // First: paused alone, it plays on for up to 0.1 seconds.
    this.element.srcObject = null;
    this.element.pause();
  }

  dispose(): void {
    if (this.state === "disposed") {
      return;
    }
    this.state = "disposed";
    this.unwatch();
    this.silence();
    safeDisconnectFrom(
      this.graph.headphoneGain,
      this.destination,
      "OutputRouting.cleanupCue"
    );
    this.tell(false);
  }
}

class BrowserOutputAdapter implements OutputBrowserAdapter {
  async createCueSink(
    graph: OutputBrowserGraph,
    deviceId: string,
    onUnplugged: (unplugged: boolean) => void
  ): Promise<OutputCueSink> {
    if (!(graph instanceof BrowserOutputGraph)) {
      throw new Error("CUE output requires a browser output graph");
    }
    if (!this.isSinkSelectionSupported()) {
      throw new Error("Output device selection is not supported");
    }

    const destination = graph.context.createMediaStreamDestination();
    const element = new Audio();
    const sink = new BrowserCueSink(
      deviceId,
      graph,
      destination,
      element,
      onUnplugged
    );
    graph.headphoneGain.connect(destination);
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
