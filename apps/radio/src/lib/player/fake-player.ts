import { mock } from "bun:test";

import { AudioUnsupportedError } from "@avoid.quest/media";
import { controlsOf, edit, set, turn } from "@avoid.quest/media/player";
import type {
  Channel,
  ChannelState,
  Player,
  PlayerOptions,
} from "@avoid.quest/media/player";
import { current, next as nextIn } from "@avoid.quest/media/queue";
import { Effect, Equal } from "effect";

import { modes } from "./current";
import type { DeckTrack } from "./track";

const IDLE: ChannelState<DeckTrack> = {
  buffering: false,
  duration: undefined,
  effects: "off",
  effectsProblem: undefined,
  error: undefined,
  inputChannels: undefined,
  item: undefined,
  live: undefined,
  next: undefined,
  paused: true,
  picture: false,
  refused: undefined,
  status: "idle",
  tracks: [],
  url: undefined,
  without: [],
};

const itemOf = ({ queue, source }: Channel<DeckTrack> = {}) =>
  queue ? current(queue) : source;

export const CHROME = "(X11; Linux) AppleWebKit/537 Chrome/161 Safari/537";
/** Runs what follows in this browser, whatever another test file left behind, until you call what it gives. */
export const pretendBrowser = (userAgent: string): (() => void) => {
  const real = Object.getOwnPropertyDescriptor(navigator, "userAgent");
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value: userAgent,
  });
  return () => {
    Reflect.deleteProperty(navigator, "userAgent");
    if (real) {
      Object.defineProperty(navigator, "userAgent", real);
    }
  };
};

interface Heard {
  duration?: number | undefined;
  /** How loud it is on both sides, from 0 to 1. */
  level?: number | undefined;
  position?: number | undefined;
  /** What it plays by itself, past Web Audio. */
  url?: string | undefined;
}
/** A deck that plays `soundId`, for a screen that only reads it: change `heard`, and call `stop` at the end. */
export const pretendPlays = (soundId: string, deckId = "deck-a") => {
  const heard: Heard = {};
  const level = mock((id: string) => {
    const { level: loud } = heard;
    return loud === undefined || !["main", deckId].includes(id)
      ? undefined
      : { leftPeak: loud, leftRms: loud, rightPeak: loud, rightRms: loud };
  });
  const time = mock((_id: string) => heard.position ?? 0);
  const last = modes.player;
  // oxlint-disable-next-line typescript/consistent-type-assertions -- a stand-in with only what a screen reads
  modes.player = {
    level,
    get state() {
      const { duration, url } = heard;
      return {
        channels: { [deckId]: { duration, item: { id: soundId }, url } },
        outputs: {},
      };
    },
    time,
  } as unknown as NonNullable<typeof modes.player>;
  return {
    heard,
    level,
    stop: () => {
      modes.player = last;
    },
    time,
  };
};

const playsAtOnce = () => Effect.void;

/** Kit's player as far as a mode sees it: the mix is kit's own, and the test says what sounds. */
export function openFake() {
  const states: Record<string, ChannelState<DeckTrack>> = {};
  let outputs: Player<DeckTrack>["state"]["outputs"] = {};
  let told: Player<DeckTrack>["state"] = {
    channels: {},
    lead: undefined,
    outputs,
  };
  let answer: (id: string) => ReturnType<Player<DeckTrack>["play"]> =
    playsAtOnce;
  let options: PlayerOptions<DeckTrack> = {};
  let mix: Player<DeckTrack>["mix"] = { channels: {} };
  const closed = mock(() => undefined);
  /** Web Audio runs. */
  const latency = mock((): number | undefined => 0);
  const paused = mock((_id: string) => undefined);
  const played = mock((_id: string) => undefined);
  const sought = mock((_id: string, _seconds: number) => undefined);
  /** Those that a tap has just let play. */
  const freed = new Set<string>();
  const tell = () => options.onChange?.(player);
  const stateOf = (id: string) => states[id] ?? IDLE;
  const change: Player<DeckTrack>["change"] = (wish) => {
    mix = typeof wish === "function" ? wish(mix) : wish;
    for (const [id, channel] of Object.entries(mix.channels)) {
      const item = itemOf(channel);
      const last = stateOf(id);
      if (item && item.id === last.item?.id) {
        // Back to what plays, or something else about it is new.
        states[id] = { ...last, item, next: undefined };
      } else if (item?.id !== (last.next ?? last.item)?.id) {
        // What plays goes on until the next one does.
        states[id] =
          last.status === "playing" && item
            ? { ...last, next: item }
            : { ...IDLE, item, status: item ? "paused" : "idle" };
      }
    }
    tell();
  };
  const player: Player<DeckTrack> = {
    bend: () => undefined,
    change,
    controls: (id) => controlsOf(mix, id),
    follow: () => undefined,
    latency,
    level: () => undefined,
    loaded: () => 0,
    get mix() {
      return mix;
    },
    pause: (only) => {
      for (const id of only === undefined ? Object.keys(states) : [only]) {
        paused(id);
        const { item, next } = stateOf(id);
        states[id] = { ...IDLE, item: next ?? item, status: "paused" };
      }
      tell();
    },
    play: (id = "") => {
      played(id);
      return answer(id);
    },
    save: () => mix,
    seek: sought,
    set: (address, value) => change((now) => set(now, address, value)),
    show: () => () => undefined,
    get state() {
      // The same object while nothing is new, as kit's player gives.
      const lead = Object.keys(states).find((id) => !stateOf(id).paused);
      const now = { channels: { ...states }, lead, outputs };
      told = Equal.equals(now, told) ? told : now;
      return told;
    },
    subscribe: () => () => undefined,
    tap: () =>
      Effect.fail(new AudioUnsupportedError({ feature: "", message: "" })),
    time: () => 12,
    travel: () => undefined,
    turn: (address, travel) => {
      const id = address.slice(0, address.lastIndexOf(":"));
      if (address.endsWith(":play")) {
        if (stateOf(id).paused || freed.delete(id)) {
          played(id);
        } else {
          player.pause(id);
        }
      } else if (address.endsWith(":next")) {
        change((now) =>
          edit(now, id, ({ queue }) => ({ queue: queue && nextIn(queue) }))
        );
      } else {
        change((now) => turn(now, address, travel));
      }
    },
  };
  return {
    closed,
    latency,
    open: (given: PlayerOptions<DeckTrack>) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          options = given;
          change(given.mix ?? mix);
          return player;
        }),
        () => Effect.sync(closed)
      ),
    paused,
    played,
    player,
    /** What `resolve` finds for what a deck plays now. */
    resolve: (id: string, again = false) => {
      const track = itemOf(mix.channels[id]);
      if (!(track && options.resolve)) {
        throw new Error("Nothing to find");
      }
      return Effect.runPromise(Effect.result(options.resolve(track, again)));
    },
    say: (id: string, state: Partial<ChannelState<DeckTrack>>) => {
      states[id] = {
        ...IDLE,
        item: itemOf(mix.channels[id]),
        paused: false,
        ...state,
      };
      tell();
    },
    sayOutputs: (next: typeof outputs) => {
      outputs = next;
      tell();
    },
    sought,
    /** A press anywhere on the page, before its click comes: what waited for one plays. */
    tap: () => {
      for (const [id, state] of Object.entries(states)) {
        if (state.status === "blocked") {
          freed.add(id);
          states[id] = { ...state, status: "loading" };
        }
      }
      tell();
    },
    whenPlayed: (next: typeof answer) => {
      answer = next;
    },
  };
}
