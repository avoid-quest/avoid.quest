import { describe, expect, test } from "bun:test";

import {
  createDefaultEffectConfig,
  effectConfigSchema,
} from "@avoid.quest/media/opendaw";
import { edit, mixSchema } from "@avoid.quest/media/player";
import { current } from "@avoid.quest/media/queue";
import { Schema } from "effect";

import type { EffectConfig, Radio } from "@/lib/audio";
import {
  buildDjSessionFromLegacyState,
  parsePlaybackSessionRecord,
} from "@/lib/collections/playback-sessions";
import type { PlaybackSessionRecord } from "@/lib/collections/playback-sessions";
import type { OutputRoutingSettings } from "@/lib/output-routing";

import { effectsOf, mixOf, radioOn, savedOf, withOutputs } from "./mix";
import type { DjMix } from "./mix";
import type { DeckTrack } from "./track";

const SPEAKERS: OutputRoutingSettings = {
  cueDelayMs: 0,
  cueOutputId: null,
  mainDelayMs: 0,
  mainOutputId: "default",
};

const isTrack = (value: unknown): value is DeckTrack =>
  typeof value === "object" &&
  value !== null &&
  "id" in value &&
  "radio" in value;
/** What kit takes for a mix, with every effect as openDAW knows it. */
const readMix = Schema.decodeUnknownSync(
  mixSchema(Schema.declare(isTrack), effectConfigSchema)
);

const station: Radio = {
  id: "station",
  name: "A station",
  streamFormat: "hls",
  streamUrl: "https://radio.example/live.m3u8",
};
const filter = { enabled: false, frequency: 1000, gain: 0, Q: 1 };
const deck = (more: Record<string, unknown> = {}) => ({
  channelFilter: 0,
  effects: [],
  effectsDryWet: 1,
  filter: { ...filter, type: "lowpass" },
  id: "deck-a",
  muted: false,
  pan: 0,
  radio: null,
  role: "deck-a",
  speed: 1,
  volume: 1,
  ...more,
});
const sessionWith = (
  deckA: Record<string, unknown>,
  more: Record<string, unknown> = {}
): PlaybackSessionRecord =>
  parsePlaybackSessionRecord({
    channels: [
      deck(deckA),
      deck({ id: "deck-b", role: "deck-b", ...(more.deckB as object) }),
    ],
    id: "dj",
    ...more,
  });
const radioWith = (platformMetadata: object, streamUrl = ""): Radio => ({
  id: "picked",
  name: "Picked",
  platformMetadata: platformMetadata as Radio["platformMetadata"],
  streamUrl,
});
const album = (currentTrackIndex?: number): Radio =>
  radioWith(
    {
      ...(currentTrackIndex === undefined ? {} : { currentTrackIndex }),
      itemType: "playlist",
      platform: "youtube",
      tracks: [
        { name: "One", streamUrl: "https://a.example/1", videoId: "one" },
        { name: "Two", streamUrl: "", videoId: "two" },
        { name: "Gone", streamUrl: "", videoId: "" },
        { name: "One again", streamUrl: "https://a.example/1", videoId: "one" },
      ],
      url: "https://youtube.example/list",
    },
    "https://a.example/1"
  );

const base = {
  dryWet: 1,
  enabled: true,
  inputGain: 1,
  order: 0,
  outputGain: 1,
};
const gate = {
  ...base,
  attack: 1,
  floor: -60,
  hold: 10,
  id: "gate",
  inverse: false,
  release: 100,
  sidechain: { channelId: "deck-b" },
  threshold: -24,
  type: "gate",
};

const SHAPES: Readonly<Record<string, PlaybackSessionRecord>> = {
  "a full desk": sessionWith(
    {
      autoplay: false,
      channelFilter: -0.4,
      cueEnabled: true,
      effects: [
        createDefaultEffectConfig("delay", "delay", 0),
        createDefaultEffectConfig("compressor", "compressor", 1),
      ],
      effectsDryWet: 0.4,
      muted: true,
      pan: 0.25,
      radio: station,
      repeat: true,
      speed: 1.5,
      volume: 1.585,
    },
    {
      crossfadePosition: 0.2,
      headphoneVolume: 0.6,
      masterVolume: 0.8,
      tempo: 128,
    }
  ),
  "before repeat, cue, tempo and the mixer were saved": sessionWith({
    radio: { name: "Old", streamUrl: "https://radio.example/old.mp3" },
  }),
  "from the decks and mixer of the first DJ mode":
    buildDjSessionFromLegacyState({
      legacyDecks: [
        { id: "deck-a", pan: -0.25, radio: station, speed: 1.1, volume: 0.7 },
        { id: "deck-b", muted: true, radio: station, volume: 0.9 },
      ],
      legacyMixer: {
        crossfadePosition: 0.2,
        deckACueEnabled: true,
        headphoneVolume: 0.6,
        masterVolume: 0.8,
      },
    }),
  "nothing yet": buildDjSessionFromLegacyState(),
  "one effect in another, keyed by the other deck": sessionWith({
    effects: [
      {
        ...base,
        chains: [
          {
            effects: [gate],
            gain: 0.75,
            id: "one",
            muted: false,
            name: "One",
            order: 0,
            pan: -0.25,
            solo: true,
          },
        ],
        id: "split",
        type: "fxComposite",
      },
    ],
    radio: station,
  }),
  "with Radio's own effects from before openDAW": sessionWith({
    effects: [
      { ...base, delayTime: 0.25, feedback: 0.4, id: "d", type: "delay" },
      { ...base, id: "p", pitchFactor: 1.25, type: "pitchShifter" },
      { ...base, amount: 50, id: "x", oversample: "4x", type: "distortion" },
      { ...base, id: "l", threshold: -3, type: "limiter" },
    ],
    radio: station,
  }),
  "with an album at its second time of one song": sessionWith({
    radio: album(3),
  }),
  "with a song in the middle": sessionWith({ position: 42.5, radio: station }),
  "with an exact filter": sessionWith({
    filter: {
      enabled: true,
      frequency: 440,
      gain: 3,
      Q: 2,
      type: "peaking",
    },
    radio: station,
  }),
  "with an input": sessionWith({
    radio: radioWith({
      channelCount: 2,
      channelSelection: { left: 0, right: 1 },
      deviceId: "desk",
      deviceLabel: "Desk",
      itemType: "track",
      platform: "device-input",
      url: "",
    }),
  }),
};

const deckIn = (session: PlaybackSessionRecord, id: string) => {
  const {
    id: _,
    order,
    role,
    ...saved
  } = session.channels.find((channel) => channel.id === id) ?? {};
  return saved;
};

describe("a saved DJ session as a mix", () => {
  for (const [name, session] of Object.entries(SHAPES)) {
    test(`is one that kit takes, and gives the session back: ${name}`, () => {
      const mix = mixOf(session, { ...SPEAKERS, cueOutputId: "phones" });
      expect(() => readMix(JSON.parse(JSON.stringify(mix)))).not.toThrow();
      const { decks, mixer } = savedOf(mix);
      expect(mixer).toEqual({
        crossfadePosition: session.crossfadePosition,
        headphoneVolume: session.headphoneVolume,
        masterVolume: session.masterVolume,
        tempo: session.tempo,
      });
      expect<object>(decks["deck-a"]).toEqual(deckIn(session, "deck-a"));
      expect<object>(decks["deck-b"]).toEqual(deckIn(session, "deck-b"));
    });
  }

  test("a place that was rounded to just below the beginning is one that can be saved", () => {
    const mix = mixOf(sessionWith({ radio: station }), SPEAKERS);
    // 188 pieces of 1,024 samples at 48 kHz, added up, less all of them at once.
    const startAt = -7.993605777301127e-15;
    const { decks } = savedOf(edit(mix, "deck-a", { startAt }));
    expect(decks["deck-a"].position).toBe(0);
  });

  test("an album is a queue at its track, without those that can't play", () => {
    const mix = mixOf(sessionWith({ radio: album() }), SPEAKERS);
    const { queue } = mix.channels["deck-a"] ?? {};
    expect(queue?.entries.map(({ radio }) => radio.streamUrl)).toEqual([
      "https://a.example/1",
      "yt:two",
      "https://a.example/1",
    ]);
    expect(new Set(queue?.entries.map(({ id }) => id)).size).toBe(3);
    expect(
      queue?.entries.map(
        ({ radio: { platformMetadata: metadata } }) =>
          metadata &&
          "currentTrackIndex" in metadata &&
          metadata.currentTrackIndex
      )
    ).toEqual([0, 1, 3]);
    const last = mixOf(sessionWith({ radio: album(3) }), SPEAKERS);
    expect(last.channels["deck-a"]?.queue?.currentIndex).toBe(2);
  });

  test("an address that no track has any more still plays first", () => {
    const renewed = { ...album(), streamUrl: "https://a.example/new" };
    const mix = mixOf(sessionWith({ radio: renewed }), SPEAKERS);
    const { queue } = mix.channels["deck-a"] ?? {};
    expect(queue && current(queue)?.radio.streamUrl).toBe(
      "https://a.example/new"
    );
    expect(queue?.currentIndex).toBe(0);
  });

  test("a list longer than a queue usually holds is all there", () => {
    const tracks = Array.from({ length: 700 }, (_, index) => ({
      name: `${index}`,
      streamUrl: `https://a.example/${index}`,
    }));
    const radio = radioWith(
      { itemType: "album", platform: "bandcamp", tracks, url: "" },
      "https://a.example/650"
    );
    const { queue } =
      mixOf(sessionWith({ radio }), SPEAKERS).channels["deck-a"] ?? {};
    expect(queue?.entries).toHaveLength(700);
    expect(queue?.currentIndex).toBe(650);
    expect(queue?.maxEntries).toBeGreaterThan(700);
  });

  test("a file from before the page was loaded again is gone, and the deck stays as it was set", () => {
    const radio = radioWith(
      {
        displayName: "File",
        itemType: "track",
        objectUrl: "blob:gone",
        platform: "local-file",
        url: "",
      },
      "blob:gone"
    );
    const mix = mixOf(sessionWith({ pan: 0.5, radio }), SPEAKERS);
    expect(radioOn(mix, "deck-a")).toBeNull();
    expect(mix.channels["deck-a"]?.pan).toBe(0.5);
  });

  test("the exact filter goes first and has the sweep's place, and is no effect of the deck", () => {
    const mix = mixOf(SHAPES["with an exact filter"], SPEAKERS);
    const channel = mix.channels["deck-a"] ?? {};
    expect(channel.effects).toEqual([
      {
        enabled: true,
        frequency: 440,
        gain: 3,
        id: "strip-filter",
        q: 2,
        shape: "peaking",
        type: "nativeFilter",
      },
    ]);
    expect(effectsOf(channel)).toEqual([] satisfies EffectConfig[]);
    const delay = createDefaultEffectConfig("delay", "delay", 0);
    const both = mixOf(
      sessionWith({
        channelFilter: 0.7,
        effects: [delay],
        filter: { ...filter, enabled: true, type: "highpass" },
      }),
      SPEAKERS
    ).channels["deck-a"];
    expect(both?.filter).toBe(0);
    expect(both?.effects?.map(({ id }) => id)).toEqual([
      "strip-filter",
      "delay",
    ]);
  });
});

test("a speed that no deck has is brought into its range", () => {
  const mix = mixOf(sessionWith({ speed: 9 }), SPEAKERS);
  expect(mix.channels["deck-a"]?.speed).toBe(2);
});

test("both decks go through a group, or nothing would ask for Web Audio before the first knob", () => {
  const { channels } = mixOf(SHAPES["nothing yet"], SPEAKERS);
  expect(channels["deck-a"]?.to).toEqual({ room: 1 });
  expect(channels.room).toEqual({});
});

test("each deck is on its side of the crossfader", () => {
  const { channels, crossfader } = mixOf(SHAPES["a full desk"], SPEAKERS);
  expect(crossfader).toBe(0.2);
  expect(channels["deck-a"]?.side).toBe("a");
  expect(channels["deck-b"]?.side).toBe("b");
});

describe("the speakers", () => {
  const outputs = (
    settings: Partial<OutputRoutingSettings>
  ): DjMix["outputs"] =>
    mixOf(SHAPES["a full desk"], { ...SPEAKERS, ...settings }).outputs;

  test("play on the system's own, and the cue nowhere, until somebody picks them", () => {
    expect(outputs({})).toEqual({
      cue: { delayMs: 0, deviceId: null, volume: 0.6 },
      direct: { delayMs: 0, deviceId: undefined, volume: 0.8 },
      main: { delayMs: 0, deviceId: undefined, volume: 0.8 },
    });
    expect(
      outputs({ cueDelayMs: 20, cueOutputId: "phones", mainOutputId: "room" })
    ).toMatchObject({
      cue: { delayMs: 20, deviceId: "phones" },
      main: { deviceId: "room" },
    });
  });

  test("never play the cue on the main speaker", () => {
    expect(
      outputs({ cueOutputId: "room", mainOutputId: "room" })?.cue?.deviceId
    ).toBeNull();
  });

  test("take a deck off CUE once there are no headphones", () => {
    const isOnCue = (settings: Partial<OutputRoutingSettings>) =>
      withOutputs(
        mixOf(SHAPES["a full desk"], { ...SPEAKERS, cueOutputId: "phones" }),
        { ...SPEAKERS, ...settings }
      ).channels["deck-a"]?.cue;
    expect(isOnCue({ cueOutputId: "others" })).toBe(true);
    expect(isOnCue({ cueOutputId: null })).toBe(false);
    expect(isOnCue({ cueOutputId: "phones", mainOutputId: "phones" })).toBe(
      false
    );
  });

  test("don't make a microphone wait for the main delay", () => {
    const mix = mixOf(SHAPES["with an input"], {
      ...SPEAKERS,
      mainDelayMs: 200,
    });
    expect(mix.channels["deck-a"]?.to).toEqual({ direct: 1 });
    expect(mix.channels["deck-b"]?.to).toEqual({ room: 1 });
    expect(mix.outputs?.direct?.delayMs).toBe(0);
    expect(mix.outputs?.main?.delayMs).toBe(200);
  });
});
