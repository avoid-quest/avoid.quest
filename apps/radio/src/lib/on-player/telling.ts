import type { AudioError } from "@avoid.quest/media";
import type { ChannelState } from "@avoid.quest/media/player";
import { Equal } from "effect";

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
export const newIn = <T extends object>(now: T, before: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(now).filter(
      ([name, value]) => !Equal.equals(value, Reflect.get(before, name))
    )
  ) as Partial<T>;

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
