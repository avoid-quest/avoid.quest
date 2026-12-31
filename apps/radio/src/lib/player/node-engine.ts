import { isCoupledParameter } from "@avoid.quest/media/opendaw";
import type { ChannelState, Player } from "@avoid.quest/media/player";
import { current, skipTo, update } from "@avoid.quest/media/queue";
import type { Queue } from "@avoid.quest/media/queue";
import { Effect, Result } from "effect";

import type { Radio } from "@/lib/audio";
import { localAudioUrls } from "@/lib/audio/local-audio-playlist";
import { isDisplayAudioCancel } from "@/lib/audio/playback/display-audio";
import { toPlaybackInput } from "@/lib/audio/playback/playback-input";
import { acquireScopedSync } from "@/lib/effect-scope";
import type { ScopedValue } from "@/lib/effect-scope";
import { getCurrentTrackIndex } from "@/lib/external-url/metadata-helpers";
import { EMPTY_PLAN, enabledEffectIds } from "@/lib/node-engine/engine";
import type {
  NodeEngine,
  NodeEngineOptions,
  DeviceSinkStatus,
  StartResult,
} from "@/lib/node-engine/engine";
import { clampParam, paramKey } from "@/lib/node-engine/param-target";
import type { EngineParamTarget } from "@/lib/node-engine/param-target";
import { authoredParam, NOT_RUNNING } from "@/lib/node-engine/params";
import type { EnginePlan, LanePlan } from "@/lib/node-graph/compile";
import { retainLocalFileUrl } from "@/lib/node-graph/sources";
import {
  createPlaybackActionError,
  toRuntimeAudioError,
} from "@/lib/playback-action-errors.js";
import {
  getPlaybackChannelRuntime,
  resetPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";

import { createAddresses } from "./address";
import type { Places } from "./modulated-effects";
import { besideOthers, channelOf, CLOCK, nodeMixOf } from "./node-mix";
import type { NodeMix, Overlay } from "./node-mix";
import { followSpeakers, speakerSettings } from "./player";
import type { OpenPlayer } from "./player";
import { pressPause } from "./press";
import { getDeckProgress } from "./sound";
import { createTroubles, playStateOf, whyDry, whyPast } from "./telling";
import { queueOf } from "./track";
import type { DeckTrack } from "./track";

/** A source of the patch, and what it plays. */
interface Source {
  plan: LanePlan;
  queue: Queue<DeckTrack>;
  /** The track that the patch has, or gets. */
  trackId: string | undefined;
  error: ReturnType<typeof toRuntimeAudioError> | null;
  /** It plays, but past its effects. */
  past: ReturnType<typeof toRuntimeAudioError> | null;
  readonly troubleOf: ReturnType<typeof createTroubles>;
}

const radioOf = ({ radio }: LanePlan): Radio => radio;
const trackIndexOf = ({ radio }: DeckTrack): number =>
  getCurrentTrackIndex(radio.platformMetadata, radio.streamUrl);

/**
 * The part of a lane that needs a new sound when it changes. Renaming a
 * saved station keeps playing; a new stream, or a new stream format or
 * platform that changes how it loads, starts over. An Audio input starts
 * over on a new device or echo cancellation, which are capture
 * constraints; its channels switch live.
 */
function sourceKey(plan: LanePlan): string {
  const { source, transport } = plan;
  const radio = radioOf(plan);
  if (source.kind === "device") {
    return JSON.stringify(["device", source.deviceId, source.echoCancellation]);
  }
  return JSON.stringify([
    transport !== null,
    radio.id ?? null,
    radio.streamUrl,
    // The same song again, later in its list, starts over.
    getCurrentTrackIndex(radio.platformMetadata, radio.streamUrl),
    toPlaybackInput(radio),
  ]);
}

const queueFor = (plan: LanePlan): Queue<DeckTrack> => {
  const { source } = plan;
  const queue = queueOf(radioOf(plan));
  return source.kind === "device" && source.echoCancellation
    ? {
        ...queue,
        entries: queue.entries.map((track) => ({
          ...track,
          echoCancellation: true,
        })),
      }
    : queue;
};

const isSame = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

/**
 * Plays a patch on `createPlayer` of `@avoid.quest/media`: the compiler's plan becomes a mix.
 */
export const createNodeEngineOn =
  (openPlayer: OpenPlayer, places: Places) =>
  (options: NodeEngineOptions): NodeEngine => {
    const addresses = createAddresses(options.resolveStream);
    const sources = new Map<string, Source>();
    const overlays = new Map<string, Overlay>();
    /** Output devices that don't play, so that the main speaker does. */
    const down = new Set<string>();
    /** Channels that wait for their effects, and all that ever were. */
    const held = new Set<string>();
    const known = new Set<string>();
    const files = new Map<string, () => void>();
    const taps = new Map<string, AudioNode>();
    const tapping = new Set<string>();
    const paramListeners = new Set<() => void>();
    const tapListeners = new Set<() => void>();
    let plan: EnginePlan = EMPTY_PLAN;
    let speakers = speakerSettings();
    let open: ScopedValue<Player<DeckTrack>> | undefined;
    let effects = "";
    /** What the screens have heard of. */
    let told: Player<DeckTrack>["state"] | undefined;
    let isWaiting = false;

    const mixNow = (before?: NodeMix): NodeMix =>
      nodeMixOf(
        {
          down,
          held,
          masterVolume: Math.max(0, Math.min(1, options.masterVolume())),
          overlays: overlays.values(),
          plan,
          queues: new Map(
            [...sources].map(([id, { queue }]) => [id, queue] as const)
          ),
          speakers,
        },
        before
      );
    const remix = (): void => open?.value.change(mixNow);
    /** Modulators move many values at once, and one change is enough for them. */
    const remixSoon = (): void => {
      if (!isWaiting) {
        isWaiting = true;
        queueMicrotask(() => {
          isWaiting = false;
          remix();
        });
      }
    };

    // What Radio's screens hear of the player.

    const fail = (source: Source, userMessage: string): void => {
      const { channelId } = source.plan;
      const error = createPlaybackActionError({
        cause: undefined,
        channelId,
        mode: "node",
        radio: radioOf(source.plan),
      });
      error.userMessage = userMessage;
      options.reportError(error);
      source.error = toRuntimeAudioError(error);
      setPlaybackChannelRuntime(channelId, () => ({ error: source.error }));
    };
    const tellSource = (
      source: Source,
      state: ChannelState<DeckTrack>,
      player: Player<DeckTrack>
    ): void => {
      const { channelId } = source.plan;
      const trouble = source.troubleOf(state);
      if (trouble !== undefined) {
        const isCancelled =
          trouble && isDisplayAudioCancel(trouble.error.cause);
        source.error =
          trouble && !isCancelled ? toRuntimeAudioError(trouble.error) : null;
      }
      const playState = playStateOf(state);
      const isHeard = playState.isPlaying && !playState.isLoading;
      const past = isHeard ? whyPast(player, channelId) : undefined;
      if (past !== source.past?.message) {
        source.past = past
          ? toRuntimeAudioError(
              createPlaybackActionError({
                cause: undefined,
                fallbackMessage: past,
                mode: "node",
              })
            )
          : null;
      }
      setPlaybackChannelRuntime(channelId, () => ({
        ...playState,
        error: source.error ?? source.past,
        soundId: current(source.queue)?.id ?? null,
      }));
    };
    /** An album or a playlist went on: the patch gets the track that plays now. */
    const tellTrack = (
      id: string,
      source: Source,
      { item, status }: ChannelState<DeckTrack>
    ): void => {
      const now = current(source.queue);
      if (
        !now ||
        now.id === source.trackId ||
        status !== "playing" ||
        item?.id !== now.id
      ) {
        return;
      }
      source.trackId = now.id;
      const from = radioOf(source.plan);
      const radio = addresses.playing(now);
      // So that it is the same one when it comes back from the patch.
      source.plan = { ...source.plan, radio };
      queueMicrotask(() => options.commitTrack(id, from, radio));
    };
    const holdFiles = ({ state }: Player<DeckTrack>): void => {
      const urls = new Set(
        [...sources.values()]
          .flatMap(({ plan: { channelId }, queue }) => [
            ...queue.entries,
            state.channels[channelId]?.item,
          ])
          .flatMap((track) => localAudioUrls(track?.radio))
      );
      for (const url of urls) {
        if (!files.has(url)) {
          files.set(url, retainLocalFileUrl(url));
        }
      }
      for (const [url, release] of files) {
        if (!urls.has(url)) {
          files.delete(url);
          release();
        }
      }
    };
    const tellOutputs = ({ state }: Player<DeckTrack>): boolean => {
      let isMoved = false;
      const statuses = [...plan.sinks.values()].flatMap(
        ({ deviceId, id, type }): [string, DeviceSinkStatus][] => {
          if (type !== "deviceOut") {
            return [];
          }
          const output = state.outputs[channelOf({ id, kind: "sink" })];
          const isDown =
            output?.state === "failed" || output?.state === "unplugged";
          if (isDown !== down.has(id)) {
            isMoved = true;
            if (isDown) {
              down.add(id);
            } else {
              down.delete(id);
            }
          }
          if (!deviceId) {
            return [[id, { state: "empty" }]];
          }
          if (output?.state === "failed") {
            const { code, message } = output.error;
            return [
              [
                id,
                code === "UNSUPPORTED"
                  ? { state: "unsupported" }
                  : { message, state: "failed" },
              ],
            ];
          }
          return [[id, { state: isDown ? "unplugged" : "ok" }]];
        }
      );
      const next = Object.fromEntries(statuses);
      if (!isSame(next, options.sinkStatuses.state)) {
        options.sinkStatuses.setState(() => next);
      }
      return isMoved;
    };
    /** Whose effects run, and lets those be heard that waited for them. */
    const tellEffects = ({ state }: Player<DeckTrack>): boolean => {
      const bypasses: Record<string, string> = {};
      const chains = [
        ...[...plan.lanes.values()].map((lane) => ({
          channelId: lane.channelId,
          ids: [lane.id, ...enabledEffectIds(lane.effects)],
        })),
        ...[...plan.units.values()].map((unit) => ({
          channelId: channelOf({ id: unit.id, kind: "unit" }),
          ids: enabledEffectIds(unit.effects),
        })),
      ];
      for (const { channelId, ids } of chains) {
        const channel = state.channels[channelId];
        const why = channel && whyDry(channel);
        if (why) {
          for (const id of ids) {
            bypasses[id] = why;
          }
        }
      }
      if (!isSame(bypasses, options.bypasses.state)) {
        options.bypasses.setState(() => bypasses);
      }
      let isMoved = false;
      for (const id of held) {
        const status = state.channels[id]?.effects;
        if (status !== undefined && status !== "starting") {
          held.delete(id);
          isMoved = true;
        }
      }
      const now = chains
        .map(({ channelId }) => state.channels[channelId]?.effects)
        .join(",");
      if (now !== effects) {
        effects = now;
        for (const listener of paramListeners) {
          listener();
        }
      }
      return isMoved;
    };
    const tellTaps = (): void => {
      for (const listener of tapListeners) {
        listener();
      }
    };
    /** What a follower listens to, once Web Audio is there: to ask for it opens that. */
    const followTaps = (player: Player<DeckTrack>): void => {
      const wanted = [...plan.modules.values()].filter(
        ({ kind }) => kind === "tap"
      );
      for (const id of taps.keys()) {
        if (!wanted.some((module) => module.id === id)) {
          taps.delete(id);
          tellTaps();
        }
      }
      if (Object.keys(player.state.outputs).length === 0) {
        return;
      }
      for (const module of wanted) {
        const { id } = module;
        if (!(taps.has(id) || tapping.has(id))) {
          tapping.add(id);
          Effect.runFork(
            player.tap(channelOf(module)).pipe(
              Effect.tap(({ output }) =>
                Effect.sync(() => {
                  taps.set(id, output);
                  tellTaps();
                })
              ),
              Effect.ignore,
              Effect.ensuring(Effect.sync(() => tapping.delete(id)))
            )
          );
        }
      }
    };
    const follow = (player: Player<DeckTrack>): void => {
      let isNews = player.state !== told;
      told = player.state;
      for (const source of sources.values()) {
        const queue = player.mix.channels[source.plan.channelId]?.queue;
        isNews ||= queue !== undefined && queue !== source.queue;
        source.queue = queue ?? source.queue;
      }
      if (!isNews) {
        // Only a value moved, as an LFO does 30 times a second.
        return;
      }
      for (const [id, source] of sources) {
        const { channelId } = source.plan;
        const state = player.state.channels[channelId];
        if (state) {
          tellSource(source, state, player);
          tellTrack(id, source, state);
        }
      }
      holdFiles(player);
      followTaps(player);
      const isMoved = [tellOutputs(player), tellEffects(player)].includes(true);
      if (isMoved) {
        remixSoon();
      }
    };

    // What the patch says.

    const takeSource = (lane: LanePlan): void => {
      const source = sources.get(lane.id);
      if (!source) {
        const queue = queueFor(lane);
        const about = { channelId: lane.channelId, mode: "node" } as const;
        sources.set(lane.id, {
          error: null,
          past: null,
          plan: lane,
          queue,
          trackId: current(queue)?.id,
          troubleOf: createTroubles(addresses, about, "Try another one."),
        });
        return;
      }
      const before = source.plan;
      source.plan = lane;
      if (lane.radio === before.radio) {
        return;
      }
      if (sourceKey(lane) === sourceKey(before)) {
        // Another name, or other channels of the same input.
        source.queue = update(source.queue, (track) =>
          track.id === source.trackId
            ? { ...track, radio: radioOf(lane) }
            : track
        );
        return;
      }
      source.queue = queueFor(lane);
      source.trackId = current(source.queue)?.id;
      source.error = null;
    };
    const holdNew = (): void => {
      const beside = new Set(besideOthers(plan));
      const channels = [
        ...[...plan.units.keys()].map((id) => channelOf({ id, kind: "unit" })),
        ...[...plan.modules.values()].flatMap((module) =>
          module.kind === "split"
            ? module.split.cabled.map((port) => channelOf({ ...module, port }))
            : []
        ),
      ];
      for (const id of [...known]) {
        if (!channels.includes(id)) {
          known.delete(id);
          held.delete(id);
        }
      }
      for (const id of channels) {
        if (!known.has(id) && (beside.has(id) || id.startsWith("port:"))) {
          held.add(id);
        }
        known.add(id);
      }
    };

    const play = async (laneId: string): Promise<StartResult> => {
      const source = sources.get(laneId);
      if (!(source && open)) {
        return "cancelled";
      }
      const { channelId } = source.plan;
      source.error = null;
      setPlaybackChannelRuntime(channelId, () => ({ error: null }));
      const answer = await Effect.runPromise(
        Effect.result(open.value.play(channelId))
      );
      if (Result.isSuccess(answer)) {
        return "playing";
      }
      const { failure } = answer;
      // Why it doesn't play is in the state, which `follow` tells.
      return "code" in failure && failure.code === "AbortError"
        ? "cancelled"
        : "failed";
    };

    /** What the patch says of a value, and how far it goes. */
    const authoredOf = (
      target: Exclude<EngineParamTarget, { kind: "send" }>
    ) => {
      const { laneId } = target;
      const module = [...plan.modules.values()].find(({ id }) => id === laneId);
      return authoredParam(
        plan.lanes.get(laneId) ??
          plan.units.get(laneId) ?? { effects: [], ...module },
        target
      );
    };
    const paramUnavailable = (target: EngineParamTarget): string | null => {
      if (target.kind === "send") {
        return open && plan.cables.has(target.edgeId) ? null : NOT_RUNNING;
      }
      if (!(open && authoredOf(target))) {
        return NOT_RUNNING;
      }
      if (!("effectId" in target)) {
        return null;
      }
      const { laneId: id } = target;
      const kind = plan.lanes.has(id) ? "lane" : "unit";
      const channelId = channelOf({ id, kind });
      const channel = open.value.state.channels[channelId];
      const why = channel && whyDry(channel);
      if (why) {
        return why;
      }
      const place = places.of(target.effectId);
      const effect = authoredOf(target)?.effect;
      if (!(channel?.effects === "running" && place && effect)) {
        return NOT_RUNNING;
      }
      return isCoupledParameter(target) ||
        place.host.field(place.soundId, target)
        ? null
        : "openDAW has no control for this here";
    };

    const engine: NodeEngine = {
      apply(next) {
        plan = next;
        for (const [id, { plan: lane }] of sources) {
          if (!next.lanes.has(id)) {
            sources.delete(id);
            resetPlaybackChannelRuntime(lane.channelId);
          }
        }
        for (const lane of next.lanes.values()) {
          takeSource(lane);
        }
        for (const [key, { target }] of overlays) {
          if (target.kind === "send" && !next.cables.has(target.edgeId)) {
            overlays.delete(key);
          }
        }
        holdNew();
        told = undefined;
        open?.value.change(mixNow);
      },
      clearTransient(target) {
        if (target) {
          overlays.delete(paramKey(target));
        } else {
          overlays.clear();
        }
        remixSoon();
      },
      dispose() {
        stopSpeakers();
        stopPlaces();
        open?.release();
        open = undefined;
        for (const { plan: lane } of sources.values()) {
          resetPlaybackChannelRuntime(lane.channelId);
        }
        for (const release of files.values()) {
          release();
        }
        sources.clear();
        files.clear();
        overlays.clear();
        taps.clear();
        plan = EMPTY_PLAN;
        options.bypasses.setState(() => ({}));
        options.sinkStatuses.setState(() => ({}));
      },
      masterVolumeChanged: remix,
      modulation: {
        getContext: async () => {
          if (!open) {
            throw new Error("Node mode isn't on.");
          }
          const { context } = await Effect.runPromise(open.value.tap(CLOCK));
          return context;
        },
        getNativeHost: () =>
          // oxlint-disable-next-line promise/avoid-new -- the player tells its state by calls
          new Promise((found, failed) => {
            const look = (): void => {
              const place = places.of(CLOCK);
              const status = open?.value.state.channels[CLOCK]?.effects;
              if (place) {
                found(place.host);
              } else if (!open || status === "failed") {
                failed(new Error("openDAW doesn't run here"));
              } else {
                return;
              }
              for (const stop of stops) {
                stop();
              }
            };
            const stops = [
              places.follow(look),
              open?.value.subscribe(look) ?? (() => undefined),
            ];
            look();
          }),
        // openDAW's own code comes along, which few patches need.
        loadSession: async () => {
          const { createSessionsOn } = await import("./modulation");
          return createSessionsOn(places);
        },
      },
      onParamsChanged(listener) {
        paramListeners.add(listener);
        return () => {
          paramListeners.delete(listener);
        };
      },
      onTapsChanged(listener) {
        tapListeners.add(listener);
        return () => {
          tapListeners.delete(listener);
        };
      },
      paramSoundId: (target) =>
        "laneId" in target && paramUnavailable(target) === null
          ? target.laneId
          : null,
      paramUnavailable,
      pause(laneId) {
        const source = sources.get(laneId);
        if (source && open) {
          pressPause(open.value, source.plan.channelId);
        }
      },
      pauseAll() {
        const isOn = ({ plan: { channelId } }: Source): boolean =>
          open?.value.state.channels[channelId]?.paused === false;
        const lead = open?.value.state.lead;
        const isLead = ({ plan: { channelId } }: Source): number =>
          Number(channelId === lead);
        // The one that the lock screen shows is the last, or another would take its place there.
        const on = [...sources.values()]
          .filter(isOn)
          .toSorted((a, b) => isLead(a) - isLead(b));
        for (const { plan: lane } of on) {
          engine.pause(lane.id);
        }
        // This press may have let some of them play, but was meant for those that did before.
        if (!on.every(isOn)) {
          open?.value.pause();
        }
      },
      get plan() {
        return plan;
      },
      play,
      async playAll() {
        await Promise.all(
          [...plan.lanes.values()]
            .filter(
              ({ channelId, source }) =>
                source.kind !== "device" &&
                !getPlaybackChannelRuntime(channelId).isPlaying
            )
            .map(({ id }) => play(id))
        );
      },
      async playTrack(laneId, trackIndex) {
        const source = sources.get(laneId);
        const track = source?.queue.entries.find(
          (entry) => trackIndexOf(entry) === trackIndex
        );
        const moved = source && track && skipTo(source.queue, track.id);
        if (!source) {
          return "cancelled";
        }
        if (!moved || Result.isFailure(moved)) {
          fail(source, "Couldn't load this track");
          return "failed";
        }
        source.queue = moved.success;
        remix();
        return await play(laneId);
      },
      position: (laneId) => {
        const soundId = engine.soundOf(laneId);
        return soundId ? getDeckProgress(soundId)?.position : undefined;
      },
      retryOutputDevice(sinkId) {
        const { deviceId, id = sinkId } = plan.sinks.get(sinkId) ?? {};
        const output = channelOf({ id, kind: "sink" });
        if (deviceId && open?.value.state.outputs[output]?.state === "failed") {
          open.value.change((mix) => ({
            ...mix,
            outputs: { ...mix.outputs, [output]: { deviceId: null } },
          }));
          remix();
        }
      },
      seek: (laneId, position) => {
        const source = sources.get(laneId);
        if (source) {
          open?.value.seek(source.plan.channelId, Math.max(0, position));
        }
      },
      setParam(target, value) {
        if (!Number.isFinite(value) || paramUnavailable(target) !== null) {
          return "unavailable";
        }
        const { max, min = 0 } =
          (target.kind === "send" ? undefined : authoredOf(target)?.bounds) ??
          {};
        overlays.set(paramKey(target), {
          target,
          value: clampParam(value, min, max),
        });
        remixSoon();
        return "applied";
      },
      soundOf: (laneId) => {
        const source = sources.get(laneId);
        return (source && current(source.queue)?.id) ?? null;
      },
      tap: (id) => taps.get(id) ?? null,
    };

    open = acquireScopedSync(
      openPlayer({
        onChange: follow,
        resolve: addresses.resolve,
      })
    );
    const stopPlaces = places.follow(() => {
      for (const listener of paramListeners) {
        listener();
      }
    });
    const stopSpeakers = followSpeakers((settings) => {
      speakers = settings;
      remix();
    });
    return engine;
  };
