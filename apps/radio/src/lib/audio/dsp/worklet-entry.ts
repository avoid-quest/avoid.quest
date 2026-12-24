import "./modulation-worklet";
/**
 * AudioWorklet Entry Point
 *
 * This file is bundled separately and loaded as an AudioWorklet module.
 * It wraps the DSPProcessor in an AudioWorkletProcessor class.
 */
/// <reference path="./worklet-env.d.ts" />
import { PitchShifter } from "@avoid.quest/media/effects";

import { DSPProcessor } from "./processor.js";

// Makes the tables that all of them share. Later it would stop the sound.
new PitchShifter(sampleRate).reset();

/**
 * AudioWorklet processor wrapper for DSPProcessor
 */
class CacophonyProcessor extends AudioWorkletProcessor {
  private readonly dsp: DSPProcessor;
  // Pre-allocated empty buffer to avoid GC pressure when no input
  private readonly emptyBuffer = new Float32Array(128);
  private isOver = false;

  constructor() {
    super();
    this.dsp = new DSPProcessor(sampleRate);

    // Set up message callback to send events to main thread
    this.dsp.setMessageCallback((message) => {
      this.port.postMessage(message);
    });

    // Handle messages from main thread
    this.port.onmessage = (event: MessageEvent) => {
      if (event.data?.type === "END") {
        this.isOver = true;
      } else {
        this.dsp.handleMessage(event.data);
      }
    };
  }

  override process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    _parameters: Record<string, Float32Array>
  ): boolean {
    if (this.isOver) {
      return false;
    }
    const [input, sidechain] = inputs;
    const [output] = outputs;

    if (!output || output.length < 2) {
      return true;
    }

    const [outputL, outputR] = output;

    if (!(outputL && outputR)) {
      return true;
    }

    // Get input audio from the shared Web Audio graph
    // If no input, use pre-allocated empty buffer to avoid GC pressure
    const inputL = input?.[0] ?? this.emptyBuffer;
    const inputR = input?.[1] ?? input?.[0] ?? this.emptyBuffer;

    this.dsp.process(
      inputL,
      inputR,
      outputL,
      outputR,
      0,
      outputL.length,
      sidechain?.[0],
      sidechain?.[1] ?? sidechain?.[0]
    );

    return true;
  }
}

registerProcessor("cacophony-processor", CacophonyProcessor);
