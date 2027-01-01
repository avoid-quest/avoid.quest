import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";
import { Readable } from "node:stream";

// biome-ignore lint/performance/noNamespaceImport: spies need the real module namespace to restore its exports
import * as voice from "@discordjs/voice";
import type { VoiceBasedChannel } from "discord.js";

// biome-ignore lint/performance/noNamespaceImport: spies need the real module namespace to restore its exports
import * as directAudio from "./direct-audio.js";
import type { QueueTrack } from "./queue";
// biome-ignore lint/performance/noNamespaceImport: spies need the real module namespace to restore its exports
import * as streamResolver from "./stream-resolver.js";

type GuildPlayerModule = typeof import("./guild-player");

const audioPlayerPlayMock = mock((_resource: unknown) => undefined);
const audioPlayerStopMock = mock((_force?: boolean) => true);
const createAudioResourceMock = mock((input: unknown, options: unknown) => ({
  input,
  options,
  volume: {
    setVolume: mock((_volume: number) => undefined),
  },
}));
const joinVoiceChannelMock = mock((_options: unknown) => ({
  destroy: mock(() => undefined),
  on: mock(
    (_event: string, _listener: (...args: unknown[]) => void) => undefined
  ),
  state: { status: "ready" },
  subscribe: mock((_player: unknown) => undefined),
}));

const { AudioPlayerStatus } = voice;

let emitAudioPlayerIdle:
  | ((oldState: unknown, newState: unknown) => void)
  | undefined;

const fetchDirectAudioStreamMock = mock<
  typeof import("./direct-audio.js").fetchDirectAudioStream
>(async (_url: string, _options?: { signal?: AbortSignal }) => {
  await Promise.resolve();
  throw new Error("fetchDirectAudioStream mock not configured");
});

let clearGuildPlayback!: GuildPlayerModule["clearGuildPlayback"];
let getGuildPlaybackSnapshot!: GuildPlayerModule["getGuildPlaybackSnapshot"];
let skipGuildPlayback!: GuildPlayerModule["skipGuildPlayback"];
let startGuildPlayback!: GuildPlayerModule["startGuildPlayback"];
let stopGuildPlayback!: GuildPlayerModule["stopGuildPlayback"];

function flushPromises(): Promise<void> {
  return jest.advanceTimersByTimeAsync(0);
}

/** Discord's own objects are large. A part that isn't given isn't there: code that comes to need it fails the test. */
function standIn<Whole>(parts: { [Part in keyof Whole]?: unknown }): Whole {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- A stand-in has only what the test is about, and that is the point of it.
  return parts as Whole;
}

function createVoiceChannel(guildId: string) {
  return standIn<VoiceBasedChannel>({
    client: {
      rest: {
        put: mock(() => Promise.resolve()),
      },
      user: { id: "bot-user" },
    },
    guild: {
      id: guildId,
      voiceAdapterCreator: {},
    },
    id: `voice-${guildId}`,
    members: new Map([["bot-user", {}]]),
  });
}

function createTrack(
  id: string,
  overrides: Partial<QueueTrack> = {}
): QueueTrack {
  return {
    artist: "",
    isLiveStream: false,
    platform: "static-audio",
    requestedBy: "tester",
    streamUrl: `https://audio.example/${id}.mp3`,
    title: id,
    url: `https://audio.example/${id}.mp3`,
    ...overrides,
  };
}

function createDirectAudioStream(id: string): Readable {
  return Readable.from([Buffer.from(id)]);
}

/** The connection that the bot gets when it joins next, and what happens to it. */
function nextConnection() {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const connection = {
    destroy: mock(() => undefined),
    on: mock((event: string, listener: (...args: unknown[]) => void) => {
      listeners.set(event, listener);
      return undefined;
    }),
    state: { status: "ready" },
    subscribe: mock((_player: unknown) => undefined),
  };
  joinVoiceChannelMock.mockImplementationOnce(() => connection);
  return {
    connection,
    emit: (event: string, ...args: unknown[]) =>
      listeners.get(event)?.(...args),
  };
}

async function play(guildId: string, title: string): Promise<void> {
  fetchDirectAudioStreamMock.mockImplementation((url) =>
    Promise.resolve({
      resolvedUrl: url,
      stream: createDirectAudioStream(url),
    })
  );
  await startGuildPlayback({
    guildId,
    tracks: [createTrack(title)],
    voiceChannel: createVoiceChannel(guildId),
  });
}

beforeAll(async () => {
  // Bun's mock.restore() restores spies, but not mock.module() overrides.
  // Keep every dependency real again for test files that run after this one.
  spyOn(voice, "createAudioPlayer").mockImplementation(() => {
    const state: { resource?: unknown; status: voice.AudioPlayerStatus } = {
      status: AudioPlayerStatus.Idle,
    };
    const player = {
      on: mock(
        (
          event: voice.AudioPlayerStatus,
          listener: (...args: unknown[]) => void
        ) => {
          if (event === AudioPlayerStatus.Idle) {
            emitAudioPlayerIdle = listener;
          }
          return player;
        }
      ),
      pause: mock(() => {
        player.state.status = AudioPlayerStatus.Paused;
        return true;
      }),
      play: mock((resource: unknown) => {
        player.state = {
          resource,
          status: AudioPlayerStatus.Playing,
        };
        audioPlayerPlayMock(resource);
      }),
      state,
      stop: mock((force?: boolean) => {
        player.state = { status: AudioPlayerStatus.Idle };
        audioPlayerStopMock(force);
        return true;
      }),
      unpause: mock(() => {
        player.state.status = AudioPlayerStatus.Playing;
        return true;
      }),
    };
    return standIn<voice.AudioPlayer>(player);
  });
  spyOn(voice, "createAudioResource").mockImplementation(
    (input: unknown, options: unknown) =>
      standIn<voice.AudioResource<never>>(
        createAudioResourceMock(input, options)
      )
  );
  spyOn(voice, "entersState").mockResolvedValue(standIn<voice.AudioPlayer>({}));
  spyOn(voice, "joinVoiceChannel").mockImplementation((options) =>
    standIn<voice.VoiceConnection>(joinVoiceChannelMock(options))
  );

  spyOn(directAudio, "fetchDirectAudioStream").mockImplementation(
    fetchDirectAudioStreamMock
  );

  spyOn(streamResolver, "resolveYouTubeStreamUrl").mockResolvedValue(null);

  ({
    clearGuildPlayback,
    getGuildPlaybackSnapshot,
    skipGuildPlayback,
    startGuildPlayback,
    stopGuildPlayback,
  } = await import("./guild-player"));
});

beforeEach(() => {
  jest.useFakeTimers();
  emitAudioPlayerIdle = undefined;
  audioPlayerPlayMock.mockClear();
  audioPlayerStopMock.mockClear();
  createAudioResourceMock.mockClear();
  fetchDirectAudioStreamMock.mockClear();
  joinVoiceChannelMock.mockClear();
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

afterAll(() => {
  mock.restore();
});

describe("GuildPlayer direct audio invalidation", () => {
  test("clear aborts a pending direct-audio fetch before it can play", async () => {
    const guildId = "guild-clear-pending";
    const pendingFetch = Promise.withResolvers<{
      resolvedUrl: string;
      stream: Readable;
    }>();
    let fetchSignal: AbortSignal | undefined;
    fetchDirectAudioStreamMock.mockImplementation((_url, options) => {
      fetchSignal = options?.signal;
      return pendingFetch.promise;
    });

    const startPromise = startGuildPlayback({
      guildId,
      tracks: [createTrack("first")],
      voiceChannel: createVoiceChannel(guildId),
    });
    await flushPromises();

    expect(fetchDirectAudioStreamMock).toHaveBeenCalledTimes(1);
    expect(fetchSignal?.aborted).toBe(false);
    expect(clearGuildPlayback(guildId)).toEqual({ status: "cleared" });
    expect(fetchSignal?.aborted).toBe(true);

    pendingFetch.resolve({
      resolvedUrl: "https://cdn.example/first.mp3",
      stream: createDirectAudioStream("first"),
    });
    await startPromise;
    await flushPromises();

    expect(audioPlayerPlayMock).not.toHaveBeenCalled();
  });

  test("new playback aborts stale direct-audio fetches and only plays the replacement", async () => {
    const guildId = "guild-replace-pending";
    const fetches: {
      deferred: PromiseWithResolvers<{ resolvedUrl: string; stream: Readable }>;
      signal?: AbortSignal;
    }[] = [];
    fetchDirectAudioStreamMock.mockImplementation((_url, options) => {
      const deferred = Promise.withResolvers<{
        resolvedUrl: string;
        stream: Readable;
      }>();
      fetches.push({ deferred, signal: options?.signal });
      return deferred.promise;
    });

    const firstStart = startGuildPlayback({
      guildId,
      tracks: [createTrack("first")],
      voiceChannel: createVoiceChannel(guildId),
    });
    await flushPromises();

    const secondStart = startGuildPlayback({
      guildId,
      tracks: [createTrack("second")],
      voiceChannel: createVoiceChannel(guildId),
    });
    await flushPromises();

    expect(fetches).toHaveLength(2);
    expect(fetches[0]?.signal?.aborted).toBe(true);
    expect(fetches[1]?.signal?.aborted).toBe(false);

    fetches[0]?.deferred.resolve({
      resolvedUrl: "https://cdn.example/first.mp3",
      stream: createDirectAudioStream("first"),
    });
    await firstStart;
    await flushPromises();
    expect(audioPlayerPlayMock).not.toHaveBeenCalled();

    const replacementStream = createDirectAudioStream("second");
    fetches[1]?.deferred.resolve({
      resolvedUrl: "https://cdn.example/second.mp3",
      stream: replacementStream,
    });
    await secondStart;
    await flushPromises();

    expect(audioPlayerPlayMock).toHaveBeenCalledTimes(1);
    expect(createAudioResourceMock).toHaveBeenCalledWith(
      replacementStream,
      expect.objectContaining({ inlineVolume: true })
    );
  });

  test("skip aborts a pending direct-audio fetch and starts the next track", async () => {
    const guildId = "guild-skip-pending";
    const fetches: {
      deferred: PromiseWithResolvers<{ resolvedUrl: string; stream: Readable }>;
      signal?: AbortSignal;
    }[] = [];
    fetchDirectAudioStreamMock.mockImplementation((_url, options) => {
      const deferred = Promise.withResolvers<{
        resolvedUrl: string;
        stream: Readable;
      }>();
      fetches.push({ deferred, signal: options?.signal });
      return deferred.promise;
    });

    const startPromise = startGuildPlayback({
      guildId,
      tracks: [createTrack("first"), createTrack("second")],
      voiceChannel: createVoiceChannel(guildId),
    });
    await flushPromises();

    expect(skipGuildPlayback(guildId)).toMatchObject({
      status: "playing-next",
      track: { title: "second" },
    });
    await flushPromises();

    expect(fetches).toHaveLength(2);
    expect(fetches[0]?.signal?.aborted).toBe(true);
    expect(fetches[1]?.signal?.aborted).toBe(false);

    fetches[0]?.deferred.resolve({
      resolvedUrl: "https://cdn.example/first.mp3",
      stream: createDirectAudioStream("first"),
    });
    await startPromise;
    await flushPromises();
    expect(audioPlayerPlayMock).not.toHaveBeenCalled();

    const nextStream = createDirectAudioStream("second");
    fetches[1]?.deferred.resolve({
      resolvedUrl: "https://cdn.example/second.mp3",
      stream: nextStream,
    });
    await flushPromises();

    expect(audioPlayerPlayMock).toHaveBeenCalledTimes(1);
    expect(createAudioResourceMock).toHaveBeenLastCalledWith(
      nextStream,
      expect.objectContaining({ inlineVolume: true })
    );
  });

  test("a skipped resource cannot consume the replacement track's idle event", async () => {
    const guildId = "guild-skip-delayed-idle";
    fetchDirectAudioStreamMock.mockImplementation((url) =>
      Promise.resolve({
        resolvedUrl: url,
        stream: createDirectAudioStream(url),
      })
    );

    await startGuildPlayback({
      guildId,
      tracks: [
        createTrack("first"),
        createTrack("second"),
        createTrack("third"),
      ],
      voiceChannel: createVoiceChannel(guildId),
    });
    expect(skipGuildPlayback(guildId)).toMatchObject({
      status: "playing-next",
      track: { title: "second" },
    });
    await flushPromises();
    const replacement = audioPlayerPlayMock.mock.calls.at(-1)?.[0];

    emitAudioPlayerIdle?.(
      { resource: replacement, status: AudioPlayerStatus.Playing },
      { status: AudioPlayerStatus.Idle }
    );
    await flushPromises();

    expect(fetchDirectAudioStreamMock).toHaveBeenCalledTimes(3);
    expect(audioPlayerPlayMock).toHaveBeenCalledTimes(3);
  });

  test("stop destroys the player and invalidates pending direct-audio playback", async () => {
    const guildId = "guild-stop-pending";
    const pendingFetch = Promise.withResolvers<{
      resolvedUrl: string;
      stream: Readable;
    }>();
    let fetchSignal: AbortSignal | undefined;
    fetchDirectAudioStreamMock.mockImplementation((_url, options) => {
      fetchSignal = options?.signal;
      return pendingFetch.promise;
    });

    const startPromise = startGuildPlayback({
      guildId,
      tracks: [createTrack("first")],
      voiceChannel: createVoiceChannel(guildId),
    });
    await flushPromises();

    expect(stopGuildPlayback(guildId)).toEqual({ status: "stopped" });
    expect(fetchSignal?.aborted).toBe(true);

    pendingFetch.resolve({
      resolvedUrl: "https://cdn.example/first.mp3",
      stream: createDirectAudioStream("first"),
    });
    await startPromise;
    await flushPromises();

    expect(audioPlayerPlayMock).not.toHaveBeenCalled();
  });

  test("a connection lost before stop doesn't end what plays after it", async () => {
    const guildId = "guild-rejoin";
    const { emit } = nextConnection();
    await play(guildId, "first");

    const reconnected = Promise.withResolvers<never>();
    spyOn(voice, "entersState")
      .mockReturnValueOnce(reconnected.promise)
      .mockReturnValueOnce(reconnected.promise);
    emit(voice.VoiceConnectionStatus.Disconnected);
    stopGuildPlayback(guildId);
    await play(guildId, "second");
    reconnected.reject(new Error("It took longer than five seconds"));
    await flushPromises();

    expect(getGuildPlaybackSnapshot(guildId).currentTrack?.title).toBe(
      "second"
    );
  });

  test("an error of the voice connection doesn't end the bot", async () => {
    const guildId = "guild-voice-error";
    const { emit } = nextConnection();
    await play(guildId, "first");
    const errors = spyOn(console, "error").mockImplementation(() => undefined);

    // Node ends the process when nobody listens to an "error".
    emit("error", new Error("The voice server is gone"));

    expect(errors).toHaveBeenLastCalledWith(
      `[GuildPlayer ${guildId}] Voice connection error:`,
      "The voice server is gone"
    );
    errors.mockRestore();
    stopGuildPlayback(guildId);
  });

  test("a connection that Discord closed itself isn't closed again", async () => {
    const guildId = "guild-removed";
    const { connection } = nextConnection();
    await play(guildId, "first");

    connection.state.status = voice.VoiceConnectionStatus.Destroyed;

    expect(stopGuildPlayback(guildId)).toEqual({ status: "stopped" });
    expect(connection.destroy).not.toHaveBeenCalled();
  });

  test("play joins again after Discord closed the connection", async () => {
    const guildId = "guild-back-again";
    const { connection } = nextConnection();
    await play(guildId, "first");
    connection.state.status = voice.VoiceConnectionStatus.Destroyed;

    await play(guildId, "second");

    expect(joinVoiceChannelMock).toHaveBeenCalledTimes(2);
    stopGuildPlayback(guildId);
  });

  test("a connection lost before Discord closed it doesn't end the next one", async () => {
    const guildId = "guild-offline-for-a-moment";
    const { connection, emit } = nextConnection();
    await play(guildId, "first");
    const reconnected = Promise.withResolvers<never>();
    spyOn(voice, "entersState")
      .mockReturnValueOnce(reconnected.promise)
      .mockReturnValueOnce(reconnected.promise);
    emit(voice.VoiceConnectionStatus.Disconnected);
    connection.state.status = voice.VoiceConnectionStatus.Destroyed;

    await play(guildId, "second");
    reconnected.reject(new Error("It took longer than five seconds"));
    await flushPromises();

    expect(getGuildPlaybackSnapshot(guildId).currentTrack?.title).toBe(
      "second"
    );
    stopGuildPlayback(guildId);
  });

  test("a connection that never got ready doesn't close the next one", async () => {
    const guildId = "guild-closed-too-early";
    const ready = Promise.withResolvers<never>();
    spyOn(voice, "entersState").mockReturnValueOnce(ready.promise);
    const { connection } = nextConnection();
    const first = play(guildId, "first");
    connection.state.status = voice.VoiceConnectionStatus.Destroyed;
    const next = nextConnection();
    await play(guildId, "second");

    ready.reject(new Error("It took longer than 20 seconds"));

    await expect(first).rejects.toThrow("Failed to connect");
    expect(next.connection.destroy).not.toHaveBeenCalled();
    stopGuildPlayback(guildId);
  });
});
