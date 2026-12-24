import {
  getAudioSettings,
  getDelaySettings,
} from "../../collections/settings.js";
import { onPlayer } from "../../on-player/current.js";
import { getOutputRouting } from "../../output-routing.js";
import type {
  OutputRoutingSettings,
  OutputRoutingSnapshot,
} from "../../output-routing.js";
import { getAudioContextManager } from "../playback/audio-context.js";
import type { AudioContextPerformanceSnapshot } from "../playback/audio-context.js";
import type { DeviceSourceDiagnostics } from "../playback/device-source.js";
import { AudioManager } from "./audio-manager.js";
import type { AudioPerformanceDiagnostics } from "./audio-performance.js";

const wait = (durationMs: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, durationMs));
const redactOutputDeviceId = (deviceId: string): string =>
  deviceId === "default" ? deviceId : "<redacted>";

type PlaybackStats = NonNullable<
  AudioContextPerformanceSnapshot["playbackStats"]
>;

export function summarizePlaybackWindow(
  start: PlaybackStats | null,
  end: PlaybackStats | null,
  elapsedWallTimeMs: number,
  latencyResetAtStart: boolean
) {
  if (!(start && end && elapsedWallTimeMs > 0)) {
    return null;
  }
  const totalDurationDeltaMs = end.totalDurationMs - start.totalDurationMs;
  const underrunDurationDeltaMs =
    end.underrunDurationMs - start.underrunDurationMs;
  const underrunEventsDelta = end.underrunEvents - start.underrunEvents;
  if (
    totalDurationDeltaMs < 0 ||
    underrunDurationDeltaMs < 0 ||
    underrunEventsDelta < 0 ||
    underrunDurationDeltaMs > totalDurationDeltaMs
  ) {
    return null;
  }
  return {
    averageLatencyMs: latencyResetAtStart ? end.averageLatencyMs : null,
    latencyResetAtStart,
    maximumLatencyMs: latencyResetAtStart ? end.maximumLatencyMs : null,
    minimumLatencyMs: latencyResetAtStart ? end.minimumLatencyMs : null,
    nonUnderrunDurationDeltaMs: totalDurationDeltaMs - underrunDurationDeltaMs,
    reportedDurationPercent: Number(
      ((totalDurationDeltaMs / elapsedWallTimeMs) * 100).toFixed(3)
    ),
    totalDurationDeltaMs,
    underrunDurationDeltaMs,
    underrunEventsDelta,
    underrunPercent:
      totalDurationDeltaMs === 0
        ? 0
        : Number(
            ((underrunDurationDeltaMs / totalDurationDeltaMs) * 100).toFixed(3)
          ),
  };
}

export function redactMobileInputDiagnostics(
  input: DeviceSourceDiagnostics
): DeviceSourceDiagnostics {
  return {
    ...input,
    actual: {
      ...input.actual,
      deviceId: undefined,
      groupId: undefined,
    },
    capabilities: input.capabilities
      ? {
          ...input.capabilities,
          deviceId: undefined,
          groupId: undefined,
        }
      : null,
    requested: { ...input.requested, deviceId: undefined },
  };
}

const redactOutputSettings = ({
  cueDelayMs,
  cueOutputId,
  mainDelayMs,
  mainOutputId,
}: OutputRoutingSettings): OutputRoutingSettings => ({
  cueDelayMs,
  cueOutputId: cueOutputId === null ? null : redactOutputDeviceId(cueOutputId),
  mainDelayMs,
  mainOutputId: redactOutputDeviceId(mainOutputId),
});

export function redactMobileOutputSnapshot(
  output: OutputRoutingSnapshot
): OutputRoutingSnapshot {
  return { ...output, settings: redactOutputSettings(output.settings) };
}

type KitPlayer = NonNullable<typeof onPlayer.player>;

/** Node calls a channel or a speaker by its kind and what is in the patch, which may be a station's name. */
const kindOf = (id: string): string => id.replace(/:.*$/su, "");

/** What kit's player says of itself, without a station's name or address, or a device. */
function describePlayer({
  latency,
  state,
}: Pick<KitPlayer, "latency" | "state">) {
  const seconds = latency();
  return {
    channels: Object.entries(state.channels).map(([id, channel]) => {
      const { buffering, effects, effectsProblem, error, status, without } =
        channel;
      return {
        buffering,
        effects,
        effectsProblem: effectsProblem ?? null,
        error: error && "code" in error ? error.code : (error?._tag ?? null),
        id: kindOf(id),
        status,
        without,
      };
    }),
    latencyMs: seconds === undefined ? null : seconds * 1000,
    outputs: Object.entries(state.outputs).map(([id, output]) => ({
      id: kindOf(id),
      state: output.state,
    })),
  };
}

export function summarizeCaptureLatency(input: DeviceSourceDiagnostics) {
  const capabilityMin = input.capabilities?.latency?.min;
  const capabilityMax = input.capabilities?.latency?.max;
  const selected = input.actual.latency;
  let selection: "interior" | "maximum" | "minimum" | "unknown" = "unknown";
  if (
    typeof selected === "number" &&
    typeof capabilityMin === "number" &&
    typeof capabilityMax === "number"
  ) {
    if (selected === capabilityMin) {
      selection = "minimum";
    } else if (selected === capabilityMax) {
      selection = "maximum";
    } else {
      selection = "interior";
    }
  }
  return {
    capabilityMaxMs:
      typeof capabilityMax === "number" ? capabilityMax * 1000 : null,
    capabilityMinMs:
      typeof capabilityMin === "number" ? capabilityMin * 1000 : null,
    selectedMs: typeof selected === "number" ? selected * 1000 : null,
    selection,
  };
}

function compactDiagnostics(diagnostics: AudioPerformanceDiagnostics) {
  const effects = diagnostics.effects
    ? {
        backend: diagnostics.effects.backend,
        monitoringChannelCount: diagnostics.effects.monitoringChannelCount,
        soundCount: diagnostics.effects.soundCount,
        workletCount: diagnostics.effects.workletCount,
      }
    : null;
  return {
    context: diagnostics.context,
    effects,
    inputs: diagnostics.inputs.map(({ diagnostics: input, soundId }) => {
      const redacted = redactMobileInputDiagnostics(input);
      return {
        captureLatency: summarizeCaptureLatency(input),
        diagnostics: {
          ...redacted,
          sampleRateMismatch:
            typeof redacted.actual.sampleRate === "number" &&
            diagnostics.context !== null
              ? redacted.actual.sampleRate !== diagnostics.context.sampleRate
              : null,
        },
        soundId,
      };
    }),
    topology: diagnostics.topology,
  };
}

const describeEnvironment = () => ({
  crossOriginIsolated: globalThis.crossOriginIsolated,
  hardwareConcurrency: navigator.hardwareConcurrency ?? null,
  userAgent: navigator.userAgent,
});

async function capturePlayerDiagnostic(player: KitPlayer, durationMs: number) {
  const start = describePlayer(player);
  await wait(durationMs);
  return {
    capturedAt: new Date().toISOString(),
    durationMs,
    end: describePlayer(player),
    engine: "kit",
    environment: describeEnvironment(),
    output: redactOutputSettings({
      ...getAudioSettings(),
      ...getDelaySettings(),
    }),
    start,
  };
}

export async function captureMobileAudioDiagnostic(durationMs = 5000) {
  if (onPlayer.player) {
    return await capturePlayerDiagnostic(onPlayer.player, durationMs);
  }
  const manager = AudioManager.getInstance();
  const start = manager.getPerformanceDiagnostics();
  const latencyResetAtStart = getAudioContextManager().resetPlaybackLatency();
  const startedAt = performance.now();
  await wait(durationMs);
  const elapsedWallTimeMs = performance.now() - startedAt;
  const end = manager.getPerformanceDiagnostics();
  const playbackWindow = summarizePlaybackWindow(
    start.context?.playbackStats ?? null,
    end.context?.playbackStats ?? null,
    elapsedWallTimeMs,
    latencyResetAtStart
  );
  return {
    capturedAt: new Date().toISOString(),
    durationMs,
    elapsedWallTimeMs,
    end: compactDiagnostics(end),
    environment: describeEnvironment(),
    output: redactMobileOutputSnapshot(getOutputRouting().getSnapshot()),
    playbackUnderrunEventsDelta: playbackWindow?.underrunEventsDelta ?? null,
    playbackWindow,
    start: compactDiagnostics(start),
  };
}
