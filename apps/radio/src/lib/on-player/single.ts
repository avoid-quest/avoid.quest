import { captureError } from "@avoid.quest/error";
import type { MediaSessionMetadataInput } from "@avoid.quest/media/playback";
import { edit, editOutput } from "@avoid.quest/media/player";
import type { Mix, Player } from "@avoid.quest/media/player";
import { Effect, Equal } from "effect";

import type { AudioError, Radio } from "@/lib/audio";
import { getPlaybackSessionPersistence } from "@/lib/collections/node-session-persistence";
import {
  createDefaultChannel,
  getPlaybackSession,
  playbackSessionsCollection,
  SINGLE_ACTIVE_CHANNEL_ID,
} from "@/lib/collections/playback-sessions";
import { resolveDjPlatformStreamUrl } from "@/lib/dj-platform-stream-port.js";
import { acquireScopedSync } from "@/lib/effect-scope";
import type { ScopedValue } from "@/lib/effect-scope";
import { validateRadioForMode } from "@/lib/external-url/utils";
import { sanitizeForBluetooth } from "@/lib/hooks/use-media-session";
import { getMediaSessionText } from "@/lib/metadata/display";
import type { OutputRoutingSettings } from "@/lib/output-routing.js";
import { getDefaultPlaybackActionContext } from "@/lib/playback-action-context";
import {
  capturePlaybackActionError,
  reportPlaybackActionError,
  toRuntimeAudioError,
} from "@/lib/playback-action-errors.js";
import { isSameRadio } from "@/lib/playback-actions-shared.js";
import type {
  SinglePlayback,
  SingleSelectionFailure,
} from "@/lib/single-playback";
import { isSameStation } from "@/lib/stations/external-station-workflow";
import {
  resetPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";

import { createAddresses } from "./address";
import { onPlayer } from "./current";
import { followSpeakers, lendPlayer, speakerSettings } from "./player";
import type { OpenPlayer } from "./player";
import { createPlayState, createTroubles, newIn } from "./telling";
import { trackOf } from "./track";
import type { DeckTrack } from "./track";

/** Its channel in the mix. */
const SINGLE = "single";

type SingleMix = Mix<DeckTrack>;

/** Single as its screen knows it, and what only the player can do. */
export type SingleOnPlayer = SinglePlayback & {
  /** What the lock screen says of the station: the song, once that is known. */
  show: (song: MediaSessionMetadataInput) => void;
  /** The play button: a press that lets the browser play doesn't pause it again. */
  toggle: () => void;
};

const sourceIn = ({ channels }: SingleMix): DeckTrack | undefined =>
  channels[SINGLE]?.source;

const withSpeaker = (
  mix: SingleMix,
  { mainDelayMs, mainOutputId }: OutputRoutingSettings
): SingleMix =>
  editOutput(mix, "main", {
    delayMs: mainDelayMs,
    deviceId: mainOutputId === "default" ? undefined : mainOutputId,
  });

const savedChannel = () => {
  const session = getPlaybackSession("single");
  const activeId = session?.activeChannelId ?? SINGLE_ACTIVE_CHANNEL_ID;
  return session?.channels.find(({ id }) => id === activeId);
};

/** The saved session as what should sound: a plain element, unless a speaker or a delay is set. */
const savedMix = (): SingleMix => {
  const session = getPlaybackSession("single");
  const saved = savedChannel();
  const mix: SingleMix = {
    channels: {
      [SINGLE]: {
        muted: saved?.muted,
        source: saved?.radio ? trackOf(saved.radio as Radio) : undefined,
        // Louder than it was recorded only Web Audio could play it, and that stops on a locked iPhone.
        // And a stored row may hold anything.
        volume:
          typeof saved?.volume === "number" ? Math.min(1, saved.volume) : 1,
      },
    },
    outputs: { main: { volume: session?.masterVolume } },
  };
  return withSpeaker(mix, speakerSettings());
};

/** The same one, also under another id. */
const isOneStation = (
  one: Radio | null | undefined,
  other: Radio
): one is Radio =>
  Boolean(one && (isSameRadio(one, other) || isSameStation(one, other)));

const inPlainLetters = ({
  album,
  artist,
  title,
}: MediaSessionMetadataInput): MediaSessionMetadataInput => ({
  ...(album ? { album: sanitizeForBluetooth(album) } : {}),
  ...(artist ? { artist: sanitizeForBluetooth(artist) } : {}),
  title: sanitizeForBluetooth(title),
});
const describe = (track: DeckTrack | undefined): MediaSessionMetadataInput =>
  track
    ? inPlainLetters(track.shown ?? getMediaSessionText({ radio: track.radio }))
    : { title: "" };

/**
 * Single mode on `createPlayer` of `@avoid.quest/media`. The mix says what should sound; what Radio
 * saves, and what its screens read, follows from that and from what the player says of it.
 */
export function createSingleOnPlayer({
  openPlayer,
}: {
  readonly openPlayer: OpenPlayer;
}): SingleOnPlayer {
  const addresses = createAddresses(resolveDjPlatformStreamUrl);
  let open: ScopedValue<Player<DeckTrack>> | undefined;
  let stopFollowing: (() => void) | undefined;
  /** Another mode is on: what still comes from the screen is too late. */
  let isLeft = false;
  let saved: ReturnType<typeof savedOf> | undefined;
  let playState = createPlayState();
  let troubleOf = createTroubles(addresses, { mode: "single" });
  /** Why it doesn't play, as the screen shows it until somebody tries something. */
  let shown: AudioError | null = null;
  let whenSwitchFails: ((failure: SingleSelectionFailure) => void) | undefined;
  /** What Unmute goes back to after the slider was dragged down to zero. */
  let audible = 1;

  const savedOf = (mix: SingleMix) => {
    const { muted = false, source, volume = 1 } = mix.channels[SINGLE] ?? {};
    return { muted, radio: source?.radio ?? null, volume };
  };
  const save = (mix: SingleMix): void => {
    const now = savedOf(mix);
    const fields = newIn(now, saved ?? now);
    saved ??= now;
    if (Object.keys(fields).length === 0) {
      return;
    }
    saved = now;
    try {
      getPlaybackSessionPersistence("single").update((session) => {
        const id = session.activeChannelId ?? SINGLE_ACTIVE_CHANNEL_ID;
        session.activeChannelId = id;
        const known = session.channels.find((channel) => channel.id === id);
        const channel = known ?? createDefaultChannel(id, "single-primary");
        Object.assign(channel, fields);
        if (!known) {
          session.channels.push(channel);
        }
      });
    } catch (error) {
      // What was there is damaged, and it plays all the same.
      captureError(error, {
        operation: "persistPlaybackSession",
        surface: "ui",
      });
    }
  };

  /**
   * Follows the list of stations, where one was edited or deleted. That happens in every tab: what
   * another tab chose since stays saved.
   */
  const replace = (now: Player<DeckTrack>, station: Radio | null): void => {
    const track = sourceIn(now.mix);
    if (saved && track && !isOneStation(savedChannel()?.radio, track.radio)) {
      saved = { ...saved, radio: station };
    }
    now.change((mix) =>
      edit(mix, SINGLE, {
        source: track && station ? { ...track, radio: station } : undefined,
      })
    );
  };

  const showError = (error: AudioError | null): void => {
    shown = error;
    setPlaybackChannelRuntime(SINGLE_ACTIVE_CHANNEL_ID, () => ({ error }));
  };

  const follow = ({ mix, state }: Player<DeckTrack>): void => {
    save(mix);
    const now = state.channels[SINGLE];
    if (!now) {
      return;
    }
    const trouble = troubleOf(now);
    if (trouble?.playsOn) {
      // The last station goes on, so this isn't about what the screen shows.
      const { radio, userMessage } = trouble.error;
      if (radio) {
        whenSwitchFails?.({ message: userMessage, station: radio });
      }
    } else if (trouble !== undefined) {
      shown = trouble && toRuntimeAudioError(trouble.error);
    }
    const isBlocked = now.status === "blocked";
    const play = playState(now);
    setPlaybackChannelRuntime(SINGLE_ACTIVE_CHANNEL_ID, () => ({
      ...play,
      ...(isBlocked ? { isLoading: false, isPlaying: false } : {}),
      // Any tap will do, and Play is the one that people know.
      error: isBlocked ? held(sourceIn(mix)?.radio) : shown,
      here: saved,
      soundId: sourceIn(mix)?.id ?? null,
    }));
  };

  /** The player, which the screen and the first press may ask for before the mode manager does. */
  const player = (): Player<DeckTrack> | undefined => {
    if (!(open || isLeft)) {
      open = acquireScopedSync(
        openPlayer({
          mix: savedMix(),
          nowPlaying: ({ mix }) => describe(sourceIn(mix)),
          onChange: follow,
          resolve: addresses.resolve,
        })
      );
      stopFollowing = followSpeakers((settings) =>
        open?.value.change((mix) => withSpeaker(mix, settings))
      );
    }
    return open?.value;
  };

  /** Says why when Single doesn't play this kind of thing. */
  const isRefused = (radio: Radio | undefined): boolean => {
    try {
      validateRadioForMode(radio ?? null, "single");
      return false;
    } catch (cause) {
      const error = reportPlaybackActionError(capturePlaybackActionError, {
        cause,
        channelId: SINGLE_ACTIVE_CHANNEL_ID,
        mode: "single",
        radio,
      });
      showError(toRuntimeAudioError(error));
      return true;
    }
  };
  const play = async (): Promise<void> => {
    const now = player();
    const track = now && sourceIn(now.mix);
    if (!track || isRefused(track.radio)) {
      return;
    }
    showError(null);
    // Why it doesn't is in the state, which `follow` tells.
    await Effect.runPromise(Effect.ignore(now.play(SINGLE)));
  };

  return {
    activate: async () => {
      isLeft = false;
      await playbackSessionsCollection.stateWhenReady();
      player();
    },
    deactivate: () => {
      isLeft = true;
      stopFollowing?.();
      open?.release();
      open = undefined;
      saved = undefined;
      shown = null;
      whenSwitchFails = undefined;
      playState = createPlayState();
      troubleOf = createTroubles(addresses, { mode: "single" });
      resetPlaybackChannelRuntime(SINGLE_ACTIVE_CHANNEL_ID);
      // Speakers may have been set meanwhile, which the other modes hear of from here.
      getDefaultPlaybackActionContext().lifecycle.mainOutputSettingsApplied = false;
      return Promise.resolve();
    },
    rebindStation: async (station) => {
      const now = player();
      const radio = now && sourceIn(now.mix)?.radio;
      if (
        now &&
        isOneStation(radio, station) &&
        !Equal.equals(radio, station)
      ) {
        // The same track plays on, and moves to another address if it has one now.
        replace(now, station);
      }
    },
    // The player follows the settings by itself.
    reconcileRouting: () => Promise.resolve(),
    releaseStation: async (station) => {
      const now = player();
      if (now && isSameRadio(sourceIn(now.mix)?.radio, station)) {
        showError(null);
        replace(now, null);
      }
    },
    selectStation: async (station, { onSwitchFailed, play: plays } = {}) => {
      const now = player();
      if (!now) {
        return;
      }
      if (!isSameRadio(sourceIn(now.mix)?.radio, station)) {
        if (isRefused(station)) {
          return;
        }
        showError(null);
        whenSwitchFails = onSwitchFailed;
        now.change((mix) => edit(mix, SINGLE, { source: trackOf(station) }));
      }
      if (plays && now.state.channels[SINGLE]?.paused !== false) {
        await play();
      }
    },
    setPlaying: async (playing) => {
      if (playing) {
        await play();
      } else {
        open?.value.pause(SINGLE);
      }
    },
    setVolume: (volume) => {
      const now = player();
      const before = now?.mix.channels[SINGLE]?.volume ?? 1;
      audible = volume || before || audible;
      now?.change((mix) =>
        edit(mix, SINGLE, { volume, ...(volume > 0 ? { muted: false } : {}) })
      );
    },
    show: (song) =>
      player()?.change((mix) =>
        edit(mix, SINGLE, ({ source }) => ({
          source: source && { ...source, shown: song },
        }))
      ),
    toggle: () => {
      const now = player();
      if (now && !isRefused(sourceIn(now.mix)?.radio)) {
        now.turn(`${SINGLE}:play`);
      }
    },
    toggleMute: () =>
      player()?.change((mix) =>
        edit(mix, SINGLE, ({ muted, volume = 1 }) =>
          muted || volume === 0
            ? { muted: false, volume: volume || audible }
            : { muted: true }
        )
      ),
  };
}

/** What a browser wants that plays nothing without a tap. */
const held = (radio: Radio | undefined): AudioError =>
  toRuntimeAudioError(
    new DOMException("The browser wants a tap.", "NotAllowedError"),
    "PLAY_ERROR",
    radio
  );

onPlayer.single = createSingleOnPlayer({ openPlayer: lendPlayer });
