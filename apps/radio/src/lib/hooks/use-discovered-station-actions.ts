import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import { stationIntake } from "@/lib/stations/external-station-workflow";
import { notifyStationSave } from "@/lib/stations/station-save-notification";

const showFailure =
  (otherwise: string) =>
  (error: unknown): void => {
    toast.error(error instanceof Error ? error.message : otherwise);
  };

export function createDiscoveredStationActions(
  onSelected: (radio: Radio) => void | Promise<void>
) {
  /** `onPicked` overrides `onSelected` for this pick, e.g. one Station slot. */
  const selectDiscoveredStation = (
    radio: Radio,
    onPicked: (radio: Radio) => void | Promise<void> = onSelected
  ) => {
    stationIntake
      .createSession({ origin: "discovery", radio })
      .then((result) => {
        if (!result.ok) {
          toast.error(result.error.message);
          return;
        }
        return onPicked(result.data.radio);
      })
      .catch(showFailure("Couldn't open station"));
  };

  const saveDiscoveredStation = (radio: Radio) => {
    stationIntake
      .save({ origin: "discovery", radio })
      .then((result) => {
        if (!result.ok) {
          toast.error(result.error.message);
          return;
        }
        notifyStationSave(result.data, `Saved "${result.data.radio.name}"`);
      })
      .catch(showFailure("Couldn't save station"));
  };

  return { saveDiscoveredStation, selectDiscoveredStation };
}
