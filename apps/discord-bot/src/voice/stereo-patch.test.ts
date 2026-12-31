import { expect, test } from "bun:test";
import { PassThrough } from "node:stream";

import {
  createAudioResource,
  Networking,
  NetworkingStatusCode,
  StreamType,
  VoiceConnection,
} from "@discordjs/voice";

import {
  configureStereoEncoder,
  patchConnectionForStereo,
} from "./stereo-patch";

const CONNECTION = {
  channelId: "2",
  debug: false,
  group: "default",
  guildId: "1",
  selfDeaf: true,
  selfMute: false,
};

test("a connection that becomes ready says that it speaks in stereo", () => {
  const sent: unknown[] = [];
  const networking: unknown = Object.assign(
    Object.create(Networking.prototype),
    {
      _state: {
        code: NetworkingStatusCode.Ready,
        connectionData: { speaking: false, ssrc: 7 },
        ws: { sendPacket: (packet: unknown) => sent.push(packet) },
      },
    }
  );
  const connection = new VoiceConnection(CONNECTION, {
    adapterCreator: () => ({
      destroy: () => undefined,
      sendPayload: () => true,
    }),
  });
  patchConnectionForStereo(connection);
  Object.assign(connection, { _state: { networking, status: "ready" } });
  connection.emit("stateChange", connection.state, connection.state);

  connection.setSpeaking(true);
  connection.setSpeaking(true);
  connection.setSpeaking(false);

  expect(sent).toEqual([
    { d: { delay: 0, speaking: 3, ssrc: 7 }, op: 5 },
    { d: { delay: 0, speaking: 0, ssrc: 7 }, op: 5 },
  ]);
});

test("the Opus encoder goes past prism-media's 128 kbps, in stereo", () => {
  const resource = createAudioResource(new PassThrough(), {
    inlineVolume: true,
    inputType: StreamType.Raw,
  });
  const settings: unknown[] = [];
  Object.assign(resource.encoder ?? {}, {
    encoder: {
      applyEncoderCTL: (...setting: unknown[]) => settings.push(setting),
    },
  });

  configureStereoEncoder(resource);

  expect(settings).toEqual([
    [4002, 256_000],
    [4022, 2],
    [4012, 1],
    [4014, 5],
  ]);
});
