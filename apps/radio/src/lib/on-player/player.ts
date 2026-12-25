import { captureError } from "@avoid.quest/error";
import { nativeEffects } from "@avoid.quest/media/effects";
import { openDaw } from "@avoid.quest/media/opendaw";
import { createPlayer } from "@avoid.quest/media/player";
import type {
  EffectsHost,
  Player,
  PlayerOptions,
} from "@avoid.quest/media/player";
import { checkAudioOutput } from "@avoid.quest/media/routing";
import { Effect, Scope } from "effect";

import {
  getAudioSettings,
  getDelaySettings,
  settingsCollection,
} from "@/lib/collections/settings";
import { saveOutputSettings } from "@/lib/output-routing.js";
import type { OutputRoutingSettings } from "@/lib/output-routing.js";

import { onPlayer } from "./current";
import { withPlaces } from "./modulated-effects";
import type { DeckTrack } from "./track";

/** What a mode brings along: its mix, what it plays from, and who hears of it. */
export type ModeOptions = Pick<
  PlayerOptions<DeckTrack>,
  "mix" | "nowPlaying" | "onChange"
> &
  Required<Pick<PlayerOptions<DeckTrack>, "resolve">>;

export type OpenPlayer = (
  options: ModeOptions
) => Effect.Effect<Player<DeckTrack>, never, Scope.Scope>;

const SILENCE = { channels: {} };

const openDawEffects = withPlaces(openDaw);
/** Where the player runs openDAW's effects. */
export const { places } = openDawEffects;

/** What the cables of a patch do. Node mode brings it along, as openDAW's filters come with it. */
const nodeEffects: EffectsHost = {
  controls: (effect) => onPlayer.nodeEffects?.controls(effect),
  // Only what knows an effect is opened.
  open: (around) => onPlayer.nodeEffects?.open(around) ?? Effect.never,
};

let player: Player<DeckTrack> | undefined;
let mode: ModeOptions | undefined;

/** There is one for the page, as openDAW leaves memory behind each time it is opened. */
const thePlayer = (): Player<DeckTrack> => {
  player ??= Effect.runSync(
    createPlayer<DeckTrack>({
      effects: [openDawEffects.host, nativeEffects, nodeEffects],
      nowPlaying: (now) => mode?.nowPlaying?.(now) ?? { title: "Radio" },
      onChange: (now) => mode?.onChange?.(now),
      onError: (error) => {
        captureError(error, { operation: "djEffects", surface: "ui" });
      },
      resolve: (track, again) =>
        mode?.resolve(track, again) ?? Effect.interrupt,
    }).pipe(Scope.provide(Scope.makeUnsafe()))
  );
  return player;
};

/**
 * Saves how the speakers are set, and the mode that is on follows. A speaker that isn't there is
 * refused before that, whether anything plays or not.
 */
export const setSpeakers = async (patch: Partial<OutputRoutingSettings>) => {
  for (const deviceId of [patch.mainOutputId, patch.cueOutputId]) {
    if (deviceId) {
      await Effect.runPromise(checkAudioOutput(deviceId));
    }
  }
  return saveOutputSettings(patch);
};

/** The one player, for as long as a mode is on: what it played fades out when that is left. */
export const lendPlayer: OpenPlayer = (options) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const lent = thePlayer();
      mode = options;
      onPlayer.player = lent;
      onPlayer.setSpeakers = setSpeakers;
      lent.change(options.mix ?? SILENCE);
      return lent;
    }),
    (lent) =>
      Effect.sync(() => {
        if (mode === options) {
          mode = undefined;
          onPlayer.player = undefined;
          onPlayer.setSpeakers = undefined;
          lent.change(SILENCE);
        }
      })
  );

/** How the speakers are set, for all modes. */
export const speakerSettings = (): OutputRoutingSettings => {
  const { cueOutputId, mainOutputId } = getAudioSettings();
  return { ...getDelaySettings(), cueOutputId, mainOutputId };
};

/** Tells whenever somebody sets them another way, until you call what it gives. */
export const followSpeakers = (
  heed: (settings: OutputRoutingSettings) => void
): (() => void) => {
  const settings = settingsCollection.subscribeChanges(() =>
    heed(speakerSettings())
  );
  return () => settings.unsubscribe();
};
