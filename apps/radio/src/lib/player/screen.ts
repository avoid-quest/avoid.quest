import type { ChannelState, Player } from "@avoid.quest/media/player";
import { current } from "@avoid.quest/media/queue";

import type { Radio } from "@/lib/audio";
import { localAudioUrls } from "@/lib/audio/local-audio-playlist";
import { getPlaybackSessionPersistence } from "@/lib/collections/node-session-persistence";
import { createPacedWrite } from "@/lib/collections/session-writes";
import type { DeckId } from "@/lib/dj-deck";
import {
  clearDjErrorSurface,
  clearDjOutputError,
  reportDjOutputError,
} from "@/lib/dj/dj-error-surface";
import { toRuntimeAudioError } from "@/lib/playback-action-errors.js";
import type { PlaybackActionError } from "@/lib/playback-action-errors.js";
import { isSameRadio } from "@/lib/same-radio";
import { djDesk } from "@/lib/stores/dj-desk-store";
import { getDjError, setDjError } from "@/lib/stores/dj-runtime-store";
import {
  resetPlaybackChannelRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";
import { SONG_TROUBLE_MS } from "@/lib/stores/song-question-store";

import type { createAddresses } from "./address";
import { forgetDesk } from "./desk-key";
import { DECKS, savedOf } from "./mix";
import type { DjMix, SavedMix } from "./mix";
import { createTroubles, newIn, playStateOf, whyDry, whyPast } from "./telling";
import type { DeckTrack } from "./track";

const UNPLUGGED =
  "The headphones were unplugged. CUE comes back when you plug them in.";

type DeckState = ChannelState<DeckTrack>;
type Outputs = Player<DeckTrack>["state"]["outputs"];

const forBothDecks = <T>(make: (deckId: DeckId) => T): Record<DeckId, T> => ({
  "deck-a": make("deck-a"),
  "deck-b": make("deck-b"),
});
const troublesOf = (addresses: ReturnType<typeof createAddresses>) =>
  forBothDecks((channelId) =>
    createTroubles(addresses, { channelId, mode: "dj" }, "Try another one.")
  );

/** Something that both decks have, and the screen follows. */
export const createShown = <T>(rest: T) => {
  let now: Readonly<Record<DeckId, T>> = forBothDecks(() => rest);
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => now,
    set: (deckId: DeckId, value: T): void => {
      if (now[deckId] !== value) {
        now = { ...now, [deckId]: value };
        for (const listener of listeners) {
          listener();
        }
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

/** Writes what is new in `now` into Radio's own record, and leaves the rest as another tab left it. */
function save(now: SavedMix, before: SavedMix): void {
  const mixer = newIn(now.mixer, before.mixer);
  const decks = DECKS.map((id) => ({
    fields: newIn(now.decks[id], before.decks[id]),
    id,
  }));
  if ([mixer, ...decks.map(({ fields }) => fields)].every(isEmpty)) {
    return;
  }
  // Should the page crash, what is saved here is newer.
  forgetDesk();
  getPlaybackSessionPersistence("dj").update((session) => {
    Object.assign(session, mixer);
    for (const { fields, id } of decks) {
      const deck = session.channels.find((channel) => channel.id === id);
      if (deck) {
        // The place is one in this tab's song, and another tab may have put its own there since.
        const isTheirs =
          !("radio" in fields) &&
          deck.radio !== null &&
          !isSameRadio(deck.radio, now.decks[id].radio);
        Object.assign(
          deck,
          fields,
          isTheirs ? { position: deck.position } : undefined
        );
      }
    }
  });
}
const isEmpty = (fields: object): boolean => Object.keys(fields).length === 0;

/**
 * What Radio's screens and its saved session get to know of the player: both are the ones that DJ
 * mode always had.
 */
export function createScreen(
  addresses: ReturnType<typeof createAddresses>,
  releaseFileUrl: (url: string) => void
) {
  /** The address of the track that each deck waits for. */
  const tracks = createShown<string | null>(null);
  /** Files somebody picked, until no deck plays them. */
  const files = new Set<string>();
  let troubles = troublesOf(addresses);
  let failures: Partial<Record<DeckId, PlaybackActionError>> = {};
  let speakers: Outputs = {};
  /** What Radio's own record has of the desk. */
  let saved: SavedMix | undefined;
  const saving = createPacedWrite(() => {
    const now = djDesk.state;
    if (now && saved) {
      const before = saved;
      saved = now;
      save(now, before);
    }
  });

  const tellEffects = (
    deckId: DeckId,
    player: Player<DeckTrack>,
    state: DeckState
  ): void => {
    const { isLoading, isPlaying } = playStateOf(state);
    const isHeard = isPlaying && !isLoading;
    const why = isHeard ? (whyDry(state) ?? whyPast(player, deckId)) : null;
    const place = `${deckId}:effects`;
    if (getDjError(place) !== (why ?? null)) {
      setDjError(why ?? null, place);
    }
  };
  const tellError = (deckId: DeckId, state: DeckState): void => {
    const trouble = troubles[deckId](state);
    if (trouble === undefined) {
      return;
    }
    failures[deckId] = trouble?.error;
    if (!trouble) {
      clearDjErrorSurface(deckId);
      return;
    }
    const { error, playsOn } = trouble;
    setDjError(error.userMessage, deckId);
    if (playsOn) {
      // Nothing is wrong with what plays, so it doesn't stay there.
      setTimeout(() => {
        if (
          failures[deckId] === error &&
          getDjError(deckId) === error.userMessage
        ) {
          setDjError(null, deckId);
        }
      }, SONG_TROUBLE_MS);
    }
  };
  const tellState = (deckId: DeckId, mix: DjMix, state: DeckState): void => {
    const queue = mix.channels[deckId]?.queue;
    const track = queue && current(queue);
    const { error, status } = state;
    const playState = playStateOf(state);
    setPlaybackChannelRuntime(deckId, () => ({
      ...playState,
      error: error && status === "failed" ? toRuntimeAudioError(error) : null,
      isStation: state.live === true,
      soundId: track?.id ?? null,
    }));
    tracks.set(
      deckId,
      playState.isLoading ? (track?.radio.streamUrl ?? null) : null
    );
  };
  const tellOutputs = (outputs: Outputs): void => {
    if (outputs === speakers) {
      return;
    }
    speakers = outputs;
    if (outputs.cue?.state === "unplugged") {
      setDjError(UNPLUGGED);
    } else if (getDjError() === UNPLUGGED) {
      setDjError(null);
    }
    clearDjOutputError();
    for (const output of Object.values(outputs)) {
      // The next tap opens one that waits for it.
      if (
        output.state === "failed" &&
        output.error.code !== "USER_GESTURE_REQUIRED"
      ) {
        reportDjOutputError(output.error);
      }
    }
  };
  const releaseFilesBut = (
    radios: readonly (Radio | null | undefined)[]
  ): void => {
    const inUse = new Set(radios.flatMap(localAudioUrls));
    for (const url of files) {
      if (!inUse.has(url)) {
        files.delete(url);
        releaseFileUrl(url);
      }
    }
  };

  const follow = (player: Player<DeckTrack>): void => {
    const { mix, state } = player;
    // With where each song is: whatever happens to a deck, that is kept too.
    const now = savedOf(player.save(), addresses.playing);
    djDesk.setState(() => now);
    saved ??= now;
    saving.ask();
    for (const deckId of DECKS) {
      const deck = state.channels[deckId];
      if (deck) {
        tellState(deckId, mix, deck);
        tellError(deckId, deck);
        tellEffects(deckId, player, deck);
      }
    }
    tellOutputs(state.outputs);
    releaseFilesBut(
      DECKS.flatMap((deckId) => [
        ...(mix.channels[deckId]?.queue?.entries ?? []),
        state.channels[deckId]?.item,
      ]).map((track) => track?.radio)
    );
  };
  return {
    /** DJ mode was left. The files on its decks are there again when it comes back. */
    close: (): void => {
      saving.flush();
      saved = undefined;
      const desk = djDesk.state;
      if (desk) {
        releaseFilesBut(
          DECKS.map((deckId) => desk.decks[deckId].radio as Radio | null)
        );
      }
      djDesk.setState(() => undefined);
      speakers = {};
      troubles = troublesOf(addresses);
      failures = {};
      for (const deckId of DECKS) {
        tracks.set(deckId, null);
        resetPlaybackChannelRuntime(deckId);
      }
      clearDjErrorSurface();
    },
    /** Saves what isn't yet. */
    flush: saving.flush,
    follow,
    /** Whether this page picked that file, and still has it. */
    has: (url: string): boolean => files.has(url),
    /** Keeps the addresses of picked files until no deck plays them. */
    hold: (urls: readonly string[]): void => {
      for (const url of urls) {
        files.add(url);
      }
    },
    tracks,
  };
}
