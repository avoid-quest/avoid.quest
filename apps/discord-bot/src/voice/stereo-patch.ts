import { NetworkingStatusCode, VoiceConnectionStatus } from "@discordjs/voice";
import type {
  AudioResource,
  Networking,
  VoiceConnection,
} from "@discordjs/voice";

// @discordjs/voice hardcodes Speaking flag 1 (Microphone), which makes Discord
// downmix to mono. Flag 3 (Microphone | Soundshare) preserves stereo.
function setSpeakingInStereo(this: Networking, speaking: boolean): void {
  const { state } = this;
  if (
    state.code !== NetworkingStatusCode.Ready ||
    state.connectionData.speaking === speaking
  ) {
    return;
  }
  state.connectionData.speaking = speaking;
  state.ws.sendPacket({
    d: {
      delay: 0,
      // oxlint-disable-next-line typescript/no-unsafe-enum-assignment -- Microphone and Soundshare at once, and none: the enum has no name for either
      speaking: speaking ? 1 | 2 : 0,
      ssrc: state.connectionData.ssrc,
    },
    // oxlint-disable-next-line typescript/no-unsafe-enum-assignment -- VoiceOpcodes.Speaking, which @discordjs/voice doesn't export
    op: 5,
  });
}

// Patches Networking.setSpeaking — pin @discordjs/voice to 0.19.x.
export function patchConnectionForStereo(connection: VoiceConnection): void {
  const patch = () => {
    const { state } = connection;
    if (state.status === VoiceConnectionStatus.Ready && state.networking) {
      state.networking.setSpeaking = setSpeakingInStereo;
    }
  };

  patch();
  connection.on("stateChange", patch);
}

// Configure the Opus encoder on an AudioResource for high-quality stereo.
// Bypasses prism-media's 128kbps cap via raw CTL calls.
export function configureStereoEncoder(resource: AudioResource): void {
  if (!resource.encoder) {
    return;
  }
  const rawEncoder: unknown = resource.encoder.encoder;
  if (typeof rawEncoder !== "object" || rawEncoder === null) {
    throw new TypeError("The audio has no Opus encoder");
  }
  const ctl: unknown =
    Reflect.get(rawEncoder, "applyEncoderCTL") ??
    Reflect.get(rawEncoder, "encoderCTL");
  if (typeof ctl !== "function") {
    throw new TypeError("The Opus encoder takes no settings");
  }
  // OPUS_SET_BITRATE, and OPUS_SET_FORCE_CHANNELS to stereo.
  Reflect.apply(ctl, rawEncoder, [4002, 256_000]);
  Reflect.apply(ctl, rawEncoder, [4022, 2]);
  resource.encoder.setFEC(true);
  resource.encoder.setPLP(0.05);
}
