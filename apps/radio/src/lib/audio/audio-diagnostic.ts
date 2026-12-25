import { getAudioSettings, getDelaySettings } from "../collections/settings.js";
import { onPlayer } from "../on-player/current.js";
import type { OutputRoutingSettings } from "../output-routing.js";

const wait = (durationMs: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, durationMs));
const redactOutputDeviceId = (deviceId: string): string =>
  deviceId === "default" ? deviceId : "<redacted>";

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

type KitPlayer = NonNullable<typeof onPlayer.player>;

/** Node calls a channel or a speaker by its kind and what is in the patch, which may be a station's name. */
const kindOf = (id: string): string => id.replace(/:.*$/su, "");

/** What the player says of itself, without a station's name or address, or a device. */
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

const describeEnvironment = () => ({
  crossOriginIsolated: globalThis.crossOriginIsolated,
  hardwareConcurrency: navigator.hardwareConcurrency ?? null,
  userAgent: navigator.userAgent,
});

const NOTHING: Pick<KitPlayer, "latency" | "state"> = {
  latency: () => undefined,
  state: { channels: {}, outputs: {} },
};

/** What "Capture audio diagnostic" in the settings gives, to be sent along with a complaint. */
export async function captureAudioDiagnostic(durationMs = 5000) {
  const start = describePlayer(onPlayer.player ?? NOTHING);
  await wait(durationMs);
  return {
    capturedAt: new Date().toISOString(),
    durationMs,
    end: describePlayer(onPlayer.player ?? NOTHING),
    engine: "kit",
    environment: describeEnvironment(),
    output: redactOutputSettings({
      ...getAudioSettings(),
      ...getDelaySettings(),
    }),
    start,
  };
}
