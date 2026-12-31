import { captureError } from "@avoid.quest/error";
import { nativeEffects } from "@avoid.quest/media/effects";
import { openDaw } from "@avoid.quest/media/opendaw";
import { createPlayer } from "@avoid.quest/media/player";
import type {
  ChannelState,
  EffectsHost,
  Player,
  PlayerOptions,
} from "@avoid.quest/media/player";
import { checkAudioOutput } from "@avoid.quest/media/routing";
import { Effect, Equal, Scope } from "effect";

import type { Radio } from "@/lib/audio";
import {
  getAudioSettings,
  getDelaySettings,
  settingsCollection,
} from "@/lib/collections/settings";
import type { OnAir } from "@/lib/metadata/display";
import { saveOutputSettings } from "@/lib/output-routing.js";
import type { OutputRoutingSettings } from "@/lib/output-routing.js";
import { isSameRadio } from "@/lib/same-radio";

import { leadStore, modes } from "./current";
import { withPlaces } from "./modulated-effects";
import { shownOf, whenPictured } from "./shown";
import type { DeckTrack } from "./track";

/** What a mode brings along: its mix, what it plays from, and who hears of a change. */
export type ModeOptions = Pick<PlayerOptions<DeckTrack>, "mix" | "onChange"> &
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
  controls: (effect) => modes.nodeEffects?.controls(effect),
  // Only what knows an effect is opened.
  open: (around) => modes.nodeEffects?.open(around) ?? Effect.never,
};

let player: Player<DeckTrack> | undefined;
let mode: ModeOptions | undefined;
let known: Parameters<typeof shownOf>[1];
let stopWaiting = (): void => undefined;

const leadOf = ({
  state: { channels, lead },
}: Player<DeckTrack>): ChannelState<DeckTrack> | undefined =>
  channels[lead ?? ""];

/** The screens follow the lead, to ask what is on there. */
const followLead = (now: Player<DeckTrack>): void => {
  const heard = leadOf(now);
  const lead = {
    isPlaying: heard?.paused === false,
    radio: heard?.item?.radio ?? null,
  };
  if (!Equal.equals(lead, leadStore.state)) {
    leadStore.setState(() => lead);
  }
};
/** Another station shows at once. On the same one, the next show waits for its picture. */
const tellOnAir = (radio: Radio, now: OnAir | null): void => {
  const tell = (pictured: OnAir | null): void => {
    known = { now: pictured, radio };
    // The lock screen is asked for again after a change, and this one changes nothing else.
    player?.change((mix) => ({ ...mix }));
  };
  stopWaiting();
  if (!isSameRadio(known?.radio, radio)) {
    tell(now);
  }
  stopWaiting = whenPictured(radio, now, tell);
};

/** There is one for the page, as openDAW leaves memory behind each time it is opened. */
const thePlayer = (): Player<DeckTrack> => {
  player ??= Effect.runSync(
    createPlayer<DeckTrack>({
      effects: [openDawEffects.host, nativeEffects, nodeEffects],
      nowPlaying: (now) => {
        const radio = leadOf(now)?.item?.radio;
        return radio ? shownOf(radio, known) : { title: "Radio" };
      },
      onChange: (now) => {
        followLead(now);
        mode?.onChange?.(now);
      },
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
      // oxlint-disable-next-line no-await-in-loop -- The main output is refused first, if both are gone.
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
      modes.player = lent;
      modes.setSpeakers = setSpeakers;
      modes.tellOnAir = tellOnAir;
      lent.change(options.mix ?? SILENCE);
      return lent;
    }),
    (lent) =>
      Effect.sync(() => {
        if (mode === options) {
          mode = undefined;
          modes.player = undefined;
          modes.setSpeakers = undefined;
          modes.tellOnAir = undefined;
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
