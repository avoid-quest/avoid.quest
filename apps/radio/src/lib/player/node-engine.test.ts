import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";

import {
  AudioCaptureError,
  AudioPlaybackError,
  AudioRoutingError,
} from "@avoid.quest/media";
import { current } from "@avoid.quest/media/queue";
import { Store } from "@tanstack/react-store";
import { Effect } from "effect";

import type { Radio } from "@/lib/audio";
import type { NodeBypasses, NodeSinkStatuses } from "@/lib/node-engine/engine";
import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";
import { compile } from "@/lib/node-graph/compile";
import { migrateNodeGraph } from "@/lib/node-graph/schema";
import {
  forgetLocalFileUrls,
  keepLocalFileUrl,
  releaseUnusedLocalFileUrls,
} from "@/lib/node-graph/sources";
import type { PlatformMetadata } from "@/lib/platform-types";
import {
  getPlaybackChannelRuntime,
  playbackRuntimeStore,
  resetAllPlaybackRuntime,
} from "@/lib/stores/playback-runtime-store";
import { standIn } from "@/lib/test-values";

import { modes } from "./current";
import { CHROME, openFake, pretendBrowser } from "./fake-player";
import type { Places } from "./modulated-effects";
import { createNodeEngineOn } from "./node-engine";
import { CLOCK } from "./node-mix";

const noop = () => undefined;

const radio = (id: string, more: Partial<Radio> = {}): Radio => ({
  enabled: true,
  id,
  name: id,
  streamUrl: `https://radio.example/${id}.mp3`,
  ...more,
});
const album = (index: number): Radio => {
  const tracks = ["one", "two", "three"].map((title) => ({
    streamUrl: `https://radio.example/${title}.mp3`,
    title,
  }));
  return radio("album", {
    platformMetadata: {
      currentTrackIndex: index,
      displayName: "album",
      duration: 0,
      fileName: "album",
      fileSize: 0,
      isLocal: false,
      itemType: "playlist",
      mimeType: "audio/mpeg",
      platform: "static-audio",
      streamUrl: tracks[index]?.streamUrl ?? "",
      tracks,
      url: "",
    },
    streamUrl: tracks[index]?.streamUrl ?? "",
  });
};
const node = (id: string, type: string, data: object = {}) => ({
  data,
  id,
  position: { x: 0, y: 0 },
  type,
});
const cable = (source: string, target: string) => ({
  id: `${source}->${target}`,
  source,
  sourceHandle: "out:audio:main",
  target,
  targetHandle: "in:audio:main",
});
const echo = node("e", "Delay", {
  effect: { ...createNodeEffectConfig("Delay", "e"), enabled: true },
});

const planOf = (nodes: object[], edges: object[]) => {
  const read = migrateNodeGraph({
    edges,
    nodes: [...nodes, node("speakers", "speakers")],
    version: 3,
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  if (read.status !== "ok") {
    throw new Error("The patch of this test is broken");
  }
  return compile(read.graph);
};
const alone = (from: Radio, data: object = {}, type = "station") =>
  planOf([node("a", type, { radio: from, ...data })], [cable("a", "speakers")]);
const tick = () => jest.advanceTimersByTimeAsync(0);

const nowhere: Places = { follow: () => () => undefined, of: () => undefined };

const openNode = (places = nowhere) => {
  const fake = openFake();
  const reported = mock((_error: unknown) => undefined);
  const commitTrack = mock((_id: string, _from: Radio, _radio: Radio) => true);
  const badges = new Store<NodeBypasses>({});
  const sinks = new Store<NodeSinkStatuses>({});
  const engine = createNodeEngineOn(
    fake.open,
    places
  )({
    bypasses: badges,
    commitTrack,
    masterVolume: () => 1,
    reportError: reported,
    resolveStream: () => Promise.resolve(null),
    sinkStatuses: sinks,
  });
  return {
    ...fake,
    badges,
    channel: (id = "n:a") => fake.player.mix.channels[id],
    commitTrack,
    engine,
    /** What a source plays. */
    playing: () => {
      const queue = fake.player.mix.channels["n:a"]?.queue;
      return queue && current(queue);
    },
    reported,
    sinks,
  };
};

let leaveBrowser = (): void => undefined;
beforeEach(() => {
  jest.useFakeTimers();
  leaveBrowser = pretendBrowser(CHROME);
});
afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  leaveBrowser();
  modes.player = undefined;
  resetAllPlaybackRuntime();
});

/** A source on a cable to Speakers. */
const only = (type: string, data: object) =>
  planOf([node("a", type, data)], [cable("a", "speakers")]);

const words = () => getPlaybackChannelRuntime("n:a").error?.message;

describe("a patch on the player", () => {
  test("plays a source, and says so on the screen", async () => {
    const { engine, played, playing, say } = openNode();
    engine.apply(alone(radio("one")));
    expect(await engine.play("a")).toBe("playing");
    expect(played).toHaveBeenCalledWith("n:a");
    say("n:a", { status: "playing" });
    expect(getPlaybackChannelRuntime("n:a")).toMatchObject({
      isPlaying: true,
      soundId: playing()?.id ?? "",
    });
    expect(engine.soundOf("a")).toBe(playing()?.id ?? "");
    expect(await engine.play("nobody")).toBe("cancelled");
  });

  test("a new name plays on, and another station starts anew", () => {
    const { engine, playing } = openNode();
    engine.apply(alone(radio("one")));
    const before = playing()?.id;
    engine.apply(alone(radio("one", { name: "Another name" })));
    expect(playing()).toMatchObject({
      id: before,
      radio: { name: "Another name" },
    });
    engine.apply(alone(radio("two")));
    expect(playing()?.id).not.toBe(before);
    expect(playing()?.radio.id).toBe("two");
  });

  const same = radio("one");
  const input = { deviceId: "usb", deviceLabel: "Mic" };
  test.each([
    ["a File", only("station", { radio: same }), only("file", { radio: same })],
    [
      "a stream of another format",
      only("station", { radio: same }),
      only("station", { radio: { ...same, streamFormat: "hls" } }),
    ],
    [
      "another input",
      only("deviceIn", input),
      only("deviceIn", { ...input, deviceId: "line" }),
    ],
    [
      "an input with echo cancellation",
      only("deviceIn", input),
      only("deviceIn", { ...input, echoCancellation: true }),
    ],
  ])("%s in the same place starts anew", (_, before, after) => {
    const { engine, playing } = openNode();
    engine.apply(before);
    const id = playing()?.id;
    engine.apply(after);
    expect(playing()?.id).toEqual(expect.any(String));
    expect(playing()?.id).not.toBe(id);
  });

  test.each([
    [
      "the speed, the loop and the headphones of a File",
      only("file", { radio: same }),
      only("file", {
        radio: same,
        strip: { cueListen: true, loop: true, speed: 1.25 },
      }),
      { cue: true, loop: true, speed: 1.25 },
    ],
    [
      "the channels and the name of an input",
      only("deviceIn", input),
      only("deviceIn", {
        ...input,
        channelSelection: { left: 1, right: 1 },
        deviceLabel: "Desk mic",
      }),
      {},
    ],
  ])("%s change while it plays", (_, before, after, heard) => {
    const { channel, engine, playing } = openNode();
    engine.apply(before);
    const id = playing()?.id;
    engine.apply(after);
    expect(playing()?.id).toBe(id);
    expect(channel()).toMatchObject(heard);
  });

  test("says why it doesn't play, once", async () => {
    const { engine, player, say, whenPlayed } = openNode();
    engine.apply(alone(radio("one")));
    const error = new AudioPlaybackError({ message: "Gone" });
    whenPlayed(() => Effect.fail(error));
    expect(await engine.play("a")).toBe("failed");
    say("n:a", { error, paused: true, status: "failed" });
    expect(getPlaybackChannelRuntime("n:a").error).not.toBeNull();
    whenPlayed(() => Effect.void);
    await engine.play("a");
    expect(getPlaybackChannelRuntime("n:a").error).toBeNull();
    expect(player.state.channels["n:a"]).toBeDefined();
  });

  test("nothing is said of what somebody stopped", async () => {
    const { engine, reported, say, whenPlayed } = openNode();
    engine.apply(alone(radio("one")));
    const stopped = new AudioPlaybackError({
      code: "AbortError",
      message: "Paused",
    });
    whenPlayed(() => Effect.fail(stopped));
    expect(await engine.play("a")).toBe("cancelled");
    expect(reported).not.toHaveBeenCalled();
    // They closed the picker themselves.
    const error = new AudioCaptureError({
      cancelled: true,
      code: "ABORTED",
      message: "Closed",
    });
    const tab = { capture: "display", deviceId: "tab", deviceLabel: "Tab" };
    engine.apply(
      planOf([node("t", "deviceIn", tab)], [cable("t", "speakers")])
    );
    say("n:t", { error, paused: true, status: "failed" });
    expect(getPlaybackChannelRuntime("n:t").error).toBeNull();
  });

  test("Play all starts what stands still, and no microphone", async () => {
    const { engine, played, player, resolve, say } = openNode();
    const mic = { deviceId: "desk", echoCancellation: true };
    engine.apply(
      planOf(
        [
          node("a", "station", { radio: radio("a") }),
          node("b", "station", { radio: radio("b") }),
          node("mic", "deviceIn", mic),
        ],
        ["a", "b", "mic"].map((id) => cable(id, "speakers"))
      )
    );
    say("n:a", { status: "playing" });
    await engine.playAll();
    expect(played.mock.calls).toEqual([["n:b"]]);
    engine.pauseAll();
    expect(player.state.channels["n:a"]?.status).toBe("paused");
    expect(await resolve("n:mic")).toMatchObject({
      success: { echoCancellation: true, input: "desk" },
    });
  });

  test("pausing all, the one that the lock screen shows is the last", () => {
    const { engine, paused, player, say } = openNode();
    engine.apply(
      planOf(
        ["a", "b"].map((id) => node(id, "station", { radio: radio(id) })),
        ["a", "b"].map((id) => cable(id, "speakers"))
      )
    );
    say("n:a", { status: "playing" });
    say("n:b", { status: "playing" });
    expect(player.state.lead).toBe("n:a");
    engine.pauseAll();
    expect(paused.mock.calls.slice(0, 2)).toEqual([["n:b"], ["n:a"]]);
  });

  test("a browser that wants a tap offers Play, and no press pauses what waits", () => {
    const { engine, paused, player, say, tap } = openNode();
    const ids = ["n:a", "n:b"];
    engine.apply(
      planOf(
        ["a", "b"].map((id) => node(id, "station", { radio: radio(id) })),
        ["a", "b"].map((id) => cable(id, "speakers"))
      )
    );
    const wait = () => {
      for (const id of ids) {
        say(id, { status: "blocked" });
      }
    };
    wait();
    for (const id of ids) {
      expect(getPlaybackChannelRuntime(id)).toMatchObject({
        error: {
          message: "Press Play again.",
        },
        isLoading: false,
        isPlaying: false,
      });
    }
    tap();
    expect(getPlaybackChannelRuntime("n:a")).toMatchObject({
      error: null,
      isPlaying: true,
    });
    // By now the button says Pause, and Space means it for all of them.
    engine.pause("a");
    wait();
    tap();
    engine.pauseAll();
    expect(paused).not.toHaveBeenCalled();
    engine.pause("a");
    expect(paused).toHaveBeenLastCalledWith("n:a");
    // One that played before stops, and the press starts no other one.
    wait();
    tap();
    engine.apply(
      planOf(
        ["a", "b", "c"].map((id) => node(id, "station", { radio: radio(id) })),
        ["a", "b", "c"].map((id) => cable(id, "speakers"))
      )
    );
    say("n:c", { status: "playing" });
    engine.pauseAll();
    expect(
      [...ids, "n:c"].map((id) => player.state.channels[id]?.paused)
    ).toEqual([true, true, true]);
  });

  test("says of a station that effects don't reach it, wherever they are on its way", () => {
    const { badges, engine, say } = openNode();
    const source = (id: string) => node(id, "station", { radio: radio(id) });
    const past = { status: "playing", without: ["mixing"] } as const;
    engine.apply(alone(radio("one")));
    say("n:a", past);
    expect(words()).toBeUndefined();
    engine.apply(
      planOf([source("a"), echo], [cable("a", "e"), cable("e", "speakers")])
    );
    say("n:a", { ...past, effects: "failed" });
    expect(words()).toBe("Effects don't reach this station here.");
    expect(badges.state.e).toBe(words() ?? "");
    const { error } = getPlaybackChannelRuntime("n:a");
    const again = { ...past, effects: "failed", muted: true } as const;
    say("n:a", again);
    // The same words don't draw the station anew.
    expect(getPlaybackChannelRuntime("n:a").error).toBe(error);
    say("n:a", {
      ...past,
      effects: "failed",
      error: new AudioPlaybackError({ message: "Gone" }),
      refused: { id: "other", radio: radio("other") },
    });
    expect(words()).toContain("Try another one.");
    say("n:a", { ...past, effects: "starting" });
    expect(words()).toBeUndefined();
    // One that two stations share, and that only the other one gets to.
    engine.apply(
      planOf(
        [source("a"), source("b"), echo],
        [cable("a", "e"), cable("b", "e"), cable("e", "speakers")]
      )
    );
    say("n:a", past);
    say("n:b", { status: "playing" });
    expect(words()).toBe("Effects don't reach this station here.");
    expect(getPlaybackChannelRuntime("n:b").error).toBeNull();
    say("n:a", { ...past, paused: true, status: "paused" });
    expect(words()).toBeUndefined();
  });

  test("seeks, and tells where it is once it is there", () => {
    const { engine, player, playing, say, sought } = openNode();
    modes.player = player;
    engine.apply(alone(radio("one"), {}, "file"));
    engine.seek("a", 30);
    engine.seek("a", -4);
    engine.seek("nobody", 1);
    expect(sought.mock.calls).toEqual([
      ["n:a", 30],
      ["n:a", 0],
    ]);
    const time = spyOn(player, "time").mockReturnValue(0);
    say("n:a", { item: playing(), status: "loading" });
    // A cue set now would write 0:00 over the one that the patch has.
    expect(engine.position("a")).toBeUndefined();
    say("n:a", { duration: 60, item: playing(), status: "playing" });
    expect(engine.position("a")).toBe(0);
    time.mockReturnValue(12);
    expect(engine.position("a")).toBe(12);
    expect(engine.position("nobody")).toBeUndefined();
  });

  test("a picked file lives for as long as something plays it", () => {
    const { engine, say } = openNode();
    const revoke = spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
    const url = "blob:https://radio.example/picked";
    keepLocalFileUrl(url);
    try {
      const file = radio("file", {
        platformMetadata: standIn<PlatformMetadata>({
          displayName: "file",
          duration: 1,
          fileName: "file",
          fileSize: 1,
          itemType: "track",
          mimeType: "audio/mpeg",
          objectUrl: url,
          platform: "local-file",
          url: "",
        }),
        streamUrl: url,
      });
      engine.apply(alone(file, {}, "file"));
      say("n:a", { status: "playing" });
      releaseUnusedLocalFileUrls();
      expect(revoke).not.toHaveBeenCalled();
      engine.apply(planOf([], []));
      say("n:other", { status: "idle" });
      releaseUnusedLocalFileUrls();
      expect(revoke).toHaveBeenCalledWith(url);
    } finally {
      revoke.mockRestore();
      forgetLocalFileUrls();
    }
  });

  test("a playlist goes on in the patch too, without starting over", async () => {
    const { commitTrack, engine, player, playing, say } = openNode();
    engine.apply(alone(album(0), {}, "file"));
    say("n:a", { status: "playing" });
    player.turn("n:a:next");
    const second = playing();
    say("n:a", { status: "loading" });
    await tick();
    expect(commitTrack).not.toHaveBeenCalled();
    say("n:a", { status: "playing" });
    say("n:a", { duration: 60, status: "playing" });
    await tick();
    expect(commitTrack).toHaveBeenCalledTimes(1);
    const [id, , radioNow] = commitTrack.mock.calls[0] ?? [];
    expect([id, radioNow?.streamUrl]).toEqual([
      "a",
      "https://radio.example/two.mp3",
    ]);
    engine.apply(alone(radioNow ?? album(1), {}, "file"));
    expect(playing()?.id).toBe(second?.id ?? "");
    expect(await engine.playTrack("a", 2)).toBe("playing");
    expect(playing()?.radio.streamUrl).toBe("https://radio.example/three.mp3");
    expect(await engine.playTrack("a", 9)).toBe("failed");
    expect(getPlaybackChannelRuntime("n:a").error).not.toBeNull();
    await engine.play("a");
    say("n:a", { status: "playing" });
    expect(getPlaybackChannelRuntime("n:a").error).toBeNull();
  });

  test("a chain beside another way is silent until its effects run", async () => {
    const { badges, channel, engine, say } = openNode();
    const sources = ["a", "b"].map((id) =>
      node(id, "station", { radio: radio(id) })
    );
    const wires = [cable("a", "e"), cable("b", "e"), cable("e", "speakers")];
    const plan = planOf([...sources, echo], [...wires, cable("a", "speakers")]);
    engine.apply(plan);
    expect(channel("unit:e")?.volume).toBe(0);
    say("unit:e", { effects: "starting" });
    await tick();
    expect(channel("unit:e")?.volume).toBe(0);
    say("unit:e", { effects: "running" });
    await tick();
    expect(channel("unit:e")?.volume).toBeUndefined();
    say("unit:e", { effects: "failed" });
    expect(badges.state).toEqual({
      e: "The effects couldn't load. Reload the page.",
    });
    // Another one by the same name waits as well.
    engine.apply(planOf(sources, [cable("a", "speakers")]));
    say("unit:e", { effects: "starting" });
    engine.apply(plan);
    expect(channel("unit:e")?.volume).toBe(0);
  });

  test("the ports of a Split are silent until they carry their own part", async () => {
    const { channel, engine, say } = openNode();
    const split = node("st", "StereoComposite", {
      effect: {
        ...createNodeEffectConfig("StereoComposite", "st"),
        enabled: true,
      },
    });
    const out = node("out", "deviceOut", { deviceId: "kitchen" });
    const port = (name: string, target: string) => ({
      ...cable("st", target),
      sourceHandle: `out:audio:${name}`,
    });
    engine.apply(
      planOf(
        [node("a", "station", { radio: radio("a") }), split, out],
        [cable("a", "st"), port("left", "out"), port("right", "speakers")]
      )
    );
    expect(channel("port:0:st")?.volume).toBe(0);
    say("port:0:st", { effects: "running" });
    await tick();
    expect(channel("port:0:st")?.volume).toBeUndefined();
    expect(channel("port:1:st")?.volume).toBe(0);
  });

  test("an unplugged output gives its cables to the main one until it is back", async () => {
    const { channel, engine, player, sayOutputs, sinks } = openNode();
    const out = node("out", "deviceOut", { deviceId: "kitchen" });
    const source = node("a", "station", { radio: radio("a") });
    engine.apply(planOf([source, out], [cable("a", "out")]));
    expect(sinks.state).toEqual({ out: { state: "ok" } });
    sayOutputs({ "sink:out": { state: "unplugged" } });
    await tick();
    expect(sinks.state).toEqual({ out: { state: "unplugged" } });
    expect(channel()?.to).toEqual({ "spare:out": 1 });
    sayOutputs({ "sink:out": { state: "running" } });
    await tick();
    expect(channel()?.to).toEqual({ "sink:out": 1 });
    const fail = (code: AudioRoutingError["code"]) => {
      const error = new AudioRoutingError({ code, message: "It can't" });
      sayOutputs({ "sink:out": { error, state: "failed" } });
    };
    fail("UNSUPPORTED");
    expect(sinks.state).toEqual({ out: { state: "unsupported" } });
    fail("NO_DEVICE");
    expect(sinks.state).toEqual({
      out: { message: "It can't", state: "failed" },
    });
    await tick();
    // Retry lets go of the device, and asks for it again.
    const asked: unknown[] = [];
    const { change } = player;
    const changes = spyOn(player, "change").mockImplementation((wish) => {
      change(wish);
      asked.push(player.mix.outputs?.["sink:out"]?.deviceId);
    });
    engine.retryOutputDevice("out");
    expect(asked).toEqual([null, "kitchen"]);
    sayOutputs({ "sink:out": { state: "running" } });
    engine.retryOutputDevice("out");
    expect(asked).toHaveLength(2);
    changes.mockRestore();
    await tick();
    // One without a device yet, which changes nothing that sounds.
    const empty = node("later", "deviceOut");
    engine.apply(planOf([source, out, empty], [cable("a", "out")]));
    expect(sinks.state).toMatchObject({ later: { state: "empty" } });
  });

  test("moves many values with one change, and lets go of them", async () => {
    const { channel, engine, player } = openNode();
    const nodes = [
      node("a", "station", { radio: radio("a") }),
      node("b", "station", { radio: radio("b") }),
      node("m", "merge"),
    ];
    const wires = [cable("a", "m"), cable("m", "speakers")];
    const plan = planOf(nodes, [...wires, cable("b", "m")]);
    engine.apply(plan);
    const pan = { kind: "pan", laneId: "a" } as const;
    const send = { edgeId: "b->m", kind: "send" } as const;
    const before = player.mix;
    expect(engine.setParam(pan, -7)).toBe("applied");
    expect(engine.setParam(send, 0.5)).toBe("applied");
    expect(player.mix).toBe(before);
    const heard = mock(() => undefined);
    const { unsubscribe } = playbackRuntimeStore.subscribe(heard);
    await tick();
    unsubscribe();
    expect(heard).not.toHaveBeenCalled();
    expect(channel()?.pan).toBe(-1);
    expect(channel("n:b")?.to).toEqual({ "sum:m": 0.5 });
    engine.clearTransient(pan);
    await tick();
    expect(channel()?.pan).toBe(0);
    expect(channel("n:b")?.to).toEqual({ "sum:m": 0.5 });
    // A cable that comes back has the level of the patch.
    engine.apply(planOf(nodes, wires));
    engine.apply(plan);
    expect(channel("n:b")?.to).toEqual({ "sum:m": 1 });
    engine.setParam(send, 0.5);
    engine.clearTransient();
    await tick();
    expect(channel("n:b")?.to).toEqual({ "sum:m": 1 });
    expect(engine.setParam({ edgeId: "gone", kind: "send" }, 1)).toBe(
      "unavailable"
    );
    expect(engine.setParam(pan, Number.NaN)).toBe("unavailable");
  });

  test("says why a value of an effect can't be moved", () => {
    const host = {
      field: (_sound: string, { field }: { field: string }) =>
        field === "feedback" ? {} : undefined,
    };
    const place = standIn<NonNullable<ReturnType<Places["of"]>>>({
      host,
      soundId: "seat",
    });
    let isThere = false;
    const { badges, engine, say } = openNode({
      follow: () => () => undefined,
      of: (id) => (isThere && id === "e" ? place : undefined),
    });
    const source = node("a", "station", { radio: radio("a") });
    engine.apply(
      planOf([source, echo], [cable("a", "e"), cable("e", "speakers")])
    );
    const why = (field: string, effectId = "e") =>
      engine.paramUnavailable({ effectId, field, kind: "effect", laneId: "a" });
    expect(why("feedback")).toBe("Nothing plays through it yet");
    say("n:a", { effects: "running" });
    expect(why("feedback")).toBe("Nothing plays through it yet");
    isThere = true;
    expect(why("feedback")).toBeNull();
    // Of openDAW's own values it can move those with a field, and Radio moves the mix itself.
    expect(why("dryWet")).toBeNull();
    expect(why("cross")).toBe("openDAW has no control for this here");
    expect(why("feedback", "gone")).toBe("Nothing plays through it yet");
    say("n:a", { effects: "failed", effectsProblem: "too-slow" });
    expect(why("feedback")).toBe("Effects are off: this device is too slow.");
    expect(badges.state.e).toBe("Effects are off: this device is too slow.");
    say("n:a", { effects: "failed", effectsProblem: "not-loaded" });
    expect(badges.state.e).toBe("The effects couldn't load. Reload the page.");
    say("n:a", { effects: "running" });
    expect(badges.state).toEqual({});
  });

  test("finds the engine for openDAW's modulators, or says that there is none", async () => {
    const host = standIn<NonNullable<ReturnType<Places["of"]>>["host"]>({});
    let heed: () => void = noop;
    let isThere = false;
    const { engine, say } = openNode({
      follow: (listener) => {
        heed = listener;
        return () => undefined;
      },
      of: (id) =>
        isThere && id === CLOCK ? { host, soundId: "seat" } : undefined,
    });
    const found = engine.modulation?.getNativeHost();
    isThere = true;
    heed();
    expect(await found).toBe(host);
    isThere = false;
    say(CLOCK, { effects: "failed" });
    await expect(engine.modulation?.getNativeHost()).rejects.toThrow("openDAW");
  });

  test("leaves nothing behind", async () => {
    const stop = mock(() => undefined);
    const { closed, engine, say } = openNode({
      follow: () => stop,
      of: () => undefined,
    });
    engine.apply(alone(radio("one")));
    say("n:a", { status: "playing" });
    engine.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(getPlaybackChannelRuntime("n:a")).toMatchObject({
      isPlaying: false,
      soundId: null,
    });
    expect(await engine.play("a")).toBe("cancelled");
  });
});
