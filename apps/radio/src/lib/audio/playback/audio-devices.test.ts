import { afterEach, describe, expect, mock, test } from "bun:test";

import { getAudioDevices, requestDevicePermission } from "./audio-devices";

const originalNavigator = globalThis.navigator;

afterEach(() => {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: originalNavigator,
  });
});

describe("asking for the microphone", () => {
  const ask = async (
    getUserMedia: () => Promise<unknown>,
    audioSession?: { type: string }
  ) => {
    const mediaDevices = { dispatchEvent: () => true, getUserMedia };
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        audioSession: audioSession ?? { type: "auto" },
        mediaDevices,
      },
    });
    return await requestDevicePermission();
  };

  test("lets go of it again", async () => {
    const stop = mock(() => undefined);
    const stream = { getTracks: () => [{ stop }] };
    expect(await ask(() => Promise.resolve(stream))).toBe("granted");
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test("works on an iPhone that plays", async () => {
    // Safari refuses a page that says it only plays, as the player does.
    const session = { type: "playback" };
    const answer = await ask(
      () =>
        session.type === "playback"
          ? Promise.reject(new DOMException("no", "InvalidStateError"))
          : Promise.resolve({ getTracks: () => [] }),
      session
    );
    expect(answer).toBe("granted");
    expect(session.type).toBe("playback");
  });

  test.each([
    ["NotAllowedError", "denied"],
    ["NotFoundError", "error"],
  ] as const)("says after %s that it is %s", async (name, answer) => {
    const refuse = () => Promise.reject(new DOMException("no", name));
    expect(await ask(refuse)).toBe(answer);
  });
});

test("lists microphones and speakers, with a name for each", async () => {
  const device = (kind: string, deviceId: string, label = "") => ({
    deviceId,
    groupId: "",
    kind,
    label,
  });
  const all = [
    device("audioinput", "desk", "Desk"),
    device("videoinput", "camera"),
    device("audiooutput", "0123456789"),
  ];
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { mediaDevices: { enumerateDevices: () => Promise.resolve(all) } },
  });
  expect(await getAudioDevices()).toMatchObject([
    { deviceId: "desk", kind: "audioinput", label: "Desk" },
    { kind: "audiooutput", label: "Output 01234567" },
  ]);
});
