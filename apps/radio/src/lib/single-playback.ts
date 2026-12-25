import type { MediaSessionMetadataInput } from "@avoid.quest/media/playback";

import type { Radio } from "@/lib/audio";

import { onPlayer } from "./on-player/current.js";

/** A Station switch that failed while the previous Station resumed. */
export type SingleSelectionFailure = {
  message: string;
  station: Radio;
};

type SelectStationOptions = {
  onSwitchFailed?: (failure: SingleSelectionFailure) => void;
  play?: boolean;
};

export type SinglePlayback = {
  activate: () => Promise<void>;
  deactivate: () => Promise<void>;
  /**
   * Points the current Channel at the Station's current record: another
   * record of the same Station (e.g. its Saved copy) without restarting it,
   * or the same record edited to a new stream, which reconnects to it.
   */
  rebindStation: (station: Radio) => Promise<void>;
  /** Stops and deselects the current Station when it no longer exists. */
  releaseStation: (station: Radio) => Promise<void>;
  /** Goes to a second of an episode. A live station has none. */
  seek: (position: number) => void;
  /**
   * Selects a Station, keeping the current play state unless `play` asks to
   * start it. When the switch fails and the previous Station resumes,
   * `onSwitchFailed` gets the failure; other failures surface as the Channel
   * error.
   */
  selectStation: (
    station: Radio,
    options?: SelectStationOptions
  ) => Promise<void>;
  setPlaying: (playing: boolean) => Promise<void>;
  setVolume: (volume: number) => void;
  /** What the lock screen says of the station: the song, once that is known. */
  show: (song: MediaSessionMetadataInput) => void;
  /** The play button: a press that lets the browser play doesn't pause it again. */
  toggle: () => void;
  toggleMute: () => void;
};

/** Single, from before its screen first shows. */
export function getSinglePlayback(): SinglePlayback {
  if (!onPlayer.single) {
    throw new Error("Single isn't loaded yet.");
  }
  return onPlayer.single;
}
