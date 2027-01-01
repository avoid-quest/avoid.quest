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

export const newIn = <T extends object>(now: T, before: T): Partial<T> => {
  const changed: Partial<T> = {};
  for (const name in now) {
    if (Object.hasOwn(now, name) && !Equal.equals(now[name], before[name])) {
      changed[name] = now[name];
    }
  }
  return changed;
};

export const playStateOf = ({
  buffering,
  next,
  status,
}: State): Omit<ChannelRuntimeState, "error" | "soundId"> => {
  const isLoading = status === "loading";
  return {
    hasEnded: status === "ended",
    isBuffering: buffering,
    isLoading:
      status !== "blocked" && (next !== undefined || (isLoading && !buffering)),
    isPlaying: status === "playing" || isLoading,
  };
};

const WHY_DRY: Readonly<Record<EffectsProblem, string>> = {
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
    return "Effects don't reach this station here.";
  }
  return isAppleToBlame(item.radio, undefined, url)
    ? noEffectsAtApple()
    : "Effects don't reach this track here.";
};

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

export const whyPast = (
  { latency, mix, state }: Pick<Player<DeckTrack>, "latency" | "mix" | "state">,
  id: string
): string | undefined => {
  const channel = state.channels[id];
  return channel?.without.includes("mixing") &&
    latency() !== undefined &&
    channel.effects !== "starting" &&
    isShaped(mix, id)
    ? past(channel)
    : undefined;
};

export type Trouble = {
  readonly error: PlaybackActionError;
  readonly playsOn: boolean;
};

const HELD = new DOMException("The browser wants a tap.", "NotAllowedError");

export function createTroubles(
  addresses: ReturnType<typeof createAddresses>,
  about: Pick<PlaybackActionErrorInput, "channelId" | "mode">,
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
      radio: failed && track?.radio,
    });
    capturePlaybackActionError(failure);
    return { error: failure, playsOn };
  };
}
