import { describe, expect, test } from "bun:test";

import { AudioPlaybackError } from "@avoid.quest/media";

import { onPlayer } from "@/lib/on-player/current";
import { openFake } from "@/lib/on-player/fake-player";

import {
  captureMobileAudioDiagnostic,
  redactMobileInputDiagnostics,
  redactMobileOutputSnapshot,
  summarizeCaptureLatency,
  summarizePlaybackWindow,
} from "./mobile-audio-diagnostic";

describe("mobile audio diagnostic", () => {
  test("classifies the selected capture latency against its range", () => {
    expect(
      summarizeCaptureLatency({
        actual: { latency: 0.04 },
        capabilities: { latency: { max: 0.04, min: 0.02 } },
      } as never)
    ).toEqual({
      capabilityMaxMs: 40,
      capabilityMinMs: 20,
      selectedMs: 40,
      selection: "maximum",
    });
  });

  test("reports playback counters and reset-scoped latency for the capture window", () => {
    expect(
      summarizePlaybackWindow(
        {
          averageLatencyMs: 7,
          maximumLatencyMs: 9,
          minimumLatencyMs: 5,
          totalDurationMs: 12_000,
          underrunDurationMs: 4,
          underrunEvents: 2,
        },
        {
          averageLatencyMs: 8,
          maximumLatencyMs: 11,
          minimumLatencyMs: 6,
          totalDurationMs: 17_000,
          underrunDurationMs: 10,
          underrunEvents: 4,
        },
        5000,
        true
      )
    ).toEqual({
      averageLatencyMs: 8,
      latencyResetAtStart: true,
      maximumLatencyMs: 11,
      minimumLatencyMs: 6,
      nonUnderrunDurationDeltaMs: 4994,
      reportedDurationPercent: 100,
      totalDurationDeltaMs: 5000,
      underrunDurationDeltaMs: 6,
      underrunEventsDelta: 2,
      underrunPercent: 0.12,
    });
  });

  test("rejects decreasing cumulative playback counters", () => {
    expect(
      summarizePlaybackWindow(
        {
          averageLatencyMs: 7,
          maximumLatencyMs: 9,
          minimumLatencyMs: 5,
          totalDurationMs: 12_000,
          underrunDurationMs: 4,
          underrunEvents: 2,
        },
        {
          averageLatencyMs: 8,
          maximumLatencyMs: 11,
          minimumLatencyMs: 6,
          totalDurationMs: 11_000,
          underrunDurationMs: 3,
          underrunEvents: 1,
        },
        5000,
        false
      )
    ).toBeNull();
  });

  test("redacts device and group identifiers from every input section", () => {
    const redacted = redactMobileInputDiagnostics({
      actual: { deviceId: "actual-device", groupId: "actual-group" },
      capabilities: {
        deviceId: "capability-device",
        groupId: "capability-group",
      },
      label: "Default",
      latencyConstraintSupported: true,
      muted: false,
      readyState: "live",
      requested: { deviceId: { exact: "requested-device" } },
    } as never);

    expect(JSON.stringify(redacted)).not.toContain("device");
    expect(JSON.stringify(redacted)).not.toContain("group");
  });

  test("redacts selected output device identifiers without changing defaults", () => {
    const redacted = redactMobileOutputSnapshot({
      cueActive: true,
      deckCueEnabled: { "deck-a": true },
      headphoneVolume: 0.5,
      settings: {
        cueDelayMs: 10,
        cueOutputId: "persistent-cue-device-id",
        mainDelayMs: 20,
        mainOutputId: "persistent-main-device-id",
      },
      sinkSelectionSupported: true,
    });

    expect(redacted).toEqual({
      cueActive: true,
      deckCueEnabled: { "deck-a": true },
      headphoneVolume: 0.5,
      settings: {
        cueDelayMs: 10,
        cueOutputId: "<redacted>",
        mainDelayMs: 20,
        mainOutputId: "<redacted>",
      },
      sinkSelectionSupported: true,
    });
    expect(
      redactMobileOutputSnapshot({
        ...redacted,
        settings: {
          ...redacted.settings,
          cueOutputId: null,
          mainOutputId: "default",
        },
      }).settings
    ).toEqual({
      cueDelayMs: 10,
      cueOutputId: null,
      mainDelayMs: 20,
      mainOutputId: "default",
    });
  });

  test("tells what kit's player does, and neither names, addresses nor devices", async () => {
    const { player, say, sayOutputs } = openFake();
    player.change({
      channels: { "deck-a": {}, "deck-b": {}, "n:src-secret-station": {} },
    });
    sayOutputs({ "sink:out-secret": { state: "running" } });
    say("deck-a", {
      effects: "failed",
      effectsProblem: "too-slow",
      status: "playing",
      url: "https://secret.example/live.mp3",
    });
    say("deck-b", {
      error: new AudioPlaybackError({
        code: "MEDIA_ERR_NETWORK",
        message: "https://secret.example is gone",
      }),
      status: "failed",
    });
    say("n:src-secret-station", { status: "playing" });
    onPlayer.player = player;
    try {
      const report = await captureMobileAudioDiagnostic(0);
      expect(report).toMatchObject({
        end: {
          channels: [
            {
              effects: "failed",
              effectsProblem: "too-slow",
              error: null,
              id: "deck-a",
              status: "playing",
            },
            { error: "MEDIA_ERR_NETWORK", id: "deck-b", status: "failed" },
            { id: "n", status: "playing" },
          ],
          latencyMs: 0,
          outputs: [{ id: "sink", state: "running" }],
        },
        engine: "kit",
        output: { mainOutputId: "default" },
      });
      expect(JSON.stringify(report)).not.toContain("secret");
    } finally {
      onPlayer.player = undefined;
    }
  });
});
