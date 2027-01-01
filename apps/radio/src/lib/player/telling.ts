import type { AudioError } from "@avoid.quest/media";
import type {
  ChannelState,
  EffectsProblem,
  Mix,
  Player,
} from "@avoid.quest/media/player";
import { Equal } from "effect";

import {
  blameApple,
  isAppleToBlame,
  isWebKitBrowser,
} from "@/lib/audio/playback/browser-support.js";
import { isLiveRadioSource } from "@/lib/audio/playback/radio-source-kind.js";
import {
  capturePlaybackActionError,
  createPlaybackActionError,
} from "@/lib/playback-action-errors.js";
import type {
  PlaybackActionError,
  PlaybackActionErrorInput,
} from "@/lib/playback-action-errors.js";
import type { ChannelRuntimeState } from "@/lib/stores/playback-runtime-store";

import type { createAddresses } from "./address";
import type { DeckTrack } from "./track";

type State = ChannelState<DeckTrack>;

/** The fields of `now` that are new, so that the others stay as another tab left them. */
export const newIn = <T extends object>(now: T, before: T): Partial<T> => {
  const changed: Partial<T> = {};
  for (const name in now) {
    if (Object.hasOwn(now, name) && !Equal.equals(now[name], before[name])) {
      changed[name] = now[name];
    }
  }
  return changed;
};

/** What a channel does, in the words of Radio's screens. */
export const playStateOf = ({
  buffering,
  next,
  status,
}: State): Omit<ChannelRuntimeState, "error" | "soundId"> => {
  const isLoading = status === "loading";
  return {
    // An album goes on by itself, so this is the end of all that the channel has.
    hasEnded: status === "ended",
    isBuffering: buffering,
    // One that waits for a tap stands still: any tap will do, and Play is the one that people know.
    isLoading:
      status !== "blocked" && (next !== undefined || (isLoading && !buffering)),
    isPlaying: status === "playing" || isLoading,
  };
};

const WHY_DRY: Readonly<Record<EffectsProblem, string>> = {
  // Safari never asks again for a part of the page that failed, not even once the network is back.
  "not-loaded": "The effects couldn't load. Reload the page.",
  "too-slow": "Effects are off: this device is too slow.",
  "unknown-effect": "One of these effects isn't known here.",
  unsupported: "This browser can't run effects.",
};
const noEffectsAtApple = (): string => blameApple("can't add effects here");
const past = ({
  item,
  live,
  url,
}: Pick<State, "item" | "live" | "url">): string => {
  if (!item || live || isLiveRadioSource(item.radio)) {
    // The player reads live radio itself where Apple gives none, so mostly the server lets nobody.
    return "Effects don't reach this station here.";
  }
  return isAppleToBlame(item.radio, undefined, url)
    ? noEffectsAtApple()
    : "Effects don't reach this track here.";
};

/** Why the effects of a channel don't run, for as long as they don't. */
export const whyDry = (
  state: Pick<
    State,
    "effects" | "effectsProblem" | "item" | "live" | "url" | "without"
  >
): string | undefined => {
  if (state.effects !== "failed") {
    return;
  }
  if (state.without.includes("mixing")) {
    return past(state);
  }
  const problem = state.effectsProblem ?? "not-loaded";
  return problem === "unsupported" && isWebKitBrowser()
    ? noEffectsAtApple()
    : WHY_DRY[problem];
};

/** Whether something is to change how a channel sounds, on its whole way to the speakers. */
const isShaped = (
  mix: Pick<Mix<DeckTrack>, "channels" | "outputs">,
  id: string
): boolean => {
  const {
    cue = false,
    effects = [],
    filter = 0,
    pan = 0,
    to = {},
    wet = 1,
  } = mix.channels[id] ?? {};
  return (
    (cue && Boolean(mix.outputs?.cue?.deviceId)) ||
    filter !== 0 ||
    pan !== 0 ||
    (wet > 0 && effects.some(({ enabled }) => enabled)) ||
    Object.keys(to).some((next) => isShaped(mix, next))
  );
};

/**
 * That a channel plays past all that is to shape it: Safari does so with WebM and with HLS that the
 * player can't decode, and every browser with a server that lets no other site read what it sends.
 */
export const whyPast = (
  { latency, mix, state }: Pick<Player<DeckTrack>, "latency" | "mix" | "state">,
  id: string
): string | undefined => {
  const channel = state.channels[id];
  // Safari lets Web Audio run only once the finger that turns the knob is up. Until then, and while
  // its effects start, it is on its way to them.
  return channel?.without.includes("mixing") &&
    latency() !== undefined &&
    channel.effects !== "starting" &&
    isShaped(mix, id)
    ? past(channel)
    : undefined;
};

/** Why something doesn't play. */
export type Trouble = {
  readonly error: PlaybackActionError;
  /** What was there before goes on in its place. */
  readonly playsOn: boolean;
};

/** What a browser says that plays nothing without a tap. */
const HELD = new DOMException("The browser wants a tap.", "NotAllowedError");

/** Tells and reports each trouble of a channel once: `null` once it is over, undefined in between. */
export function createTroubles(
  addresses: ReturnType<typeof createAddresses>,
  about: Pick<PlaybackActionErrorInput, "channelId" | "mode">,
  /** What helps while something else plays on, where that isn't Play. */
  otherStep?: string
) {
  let told: AudioError | typeof HELD | undefined;
  return ({
    error,
    item,
    refused,
    status,
  }: State): Trouble | null | undefined => {
    const isHeld = status === "blocked";
    const playsOn = refused !== undefined && !isHeld;
    // Otherwise it is still trying, or somebody ended it.
    const failed = playsOn || status === "failed" ? error : undefined;
    const now = isHeld ? HELD : failed;
    if (now === told) {
      return;
    }
    told = now;
    if (!now) {
      return null;
    }
    const track = refused ?? item;
    const failure = createPlaybackActionError({
      ...about,
      cause: failed ? addresses.reason(track, failed) : HELD,
      nextStep: playsOn ? otherStep : undefined,
      // Of a microphone it would say that somebody has to allow it.
      radio: failed && track?.radio,
    });
    capturePlaybackActionError(failure);
    return { error: failure, playsOn };
  };
}
