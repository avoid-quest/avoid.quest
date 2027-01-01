import type { Radio } from "@/lib/audio";

import { modes } from "./player/current.js";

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
  rebindStation: (station: Radio) => Promise<void>;
  releaseStation: (station: Radio) => Promise<void>;
  seek: (position: number) => void;
  selectStation: (
    station: Radio,
    options?: SelectStationOptions
  ) => Promise<void>;
  setPlaying: (playing: boolean) => Promise<void>;
  setVolume: (volume: number) => void;
  toggle: () => void;
  toggleMute: () => void;
};

export function getSinglePlayback(): SinglePlayback {
  if (!modes.single) {
    throw new Error("Single isn't loaded yet.");
  }
  return modes.single;
}
