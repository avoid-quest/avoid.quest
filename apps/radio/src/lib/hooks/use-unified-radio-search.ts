import { useStore } from "@tanstack/react-store";
import { useEffect, useState } from "react";

import type { Radio } from "@/lib/audio";
import { setStationDiscoveryPlaybackNeedsNetwork } from "@/lib/stations/station-discovery";
import type {
  StationDiscoveryResult,
  StationDiscoverySnapshot,
} from "@/lib/stations/station-discovery";
import { createProductionStationDiscovery } from "@/lib/stations/station-discovery-adapters";
import { playbackRuntimeStore } from "@/lib/stores/playback-runtime-store";

export type UnifiedRadioSearchAction = StationDiscoveryResult["action"];
export type UnifiedRadioSearchResult = StationDiscoveryResult;
export type UnifiedSearchOutput = Omit<StationDiscoverySnapshot, "isSearching">;

const INITIAL_SNAPSHOT: StationDiscoverySnapshot = {
  duplicateCount: 0,
  isSearching: false,
  results: [],
};

export function useUnifiedRadioSearch(
  query: string,
  localRadios: Radio[],
  enabled = true
) {
  const playbackNeedsNetwork = useStore(playbackRuntimeStore, (state) =>
    Object.values(state.channels).some(
      (channel) => channel.isLoading || channel.isBuffering
    )
  );
  const [discovery, setDiscovery] = useState(createProductionStationDiscovery);
  const [snapshot, setSnapshot] =
    useState<StationDiscoverySnapshot>(INITIAL_SNAPSHOT);
  const localRadiosSignature = JSON.stringify(localRadios);
  // A new list of the same stations doesn't search again.
  const [known, setKnown] = useState({
    radios: localRadios,
    signature: localRadiosSignature,
  });
  if (known.signature !== localRadiosSignature) {
    setKnown({ radios: localRadios, signature: localRadiosSignature });
  }

  useEffect(() => {
    setStationDiscoveryPlaybackNeedsNetwork(playbackNeedsNetwork);
  }, [playbackNeedsNetwork]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    return discovery.search(
      {
        knownStations: known.radios,
        playbackNeedsNetwork: Object.values(
          playbackRuntimeStore.state.channels
        ).some((channel) => channel.isLoading || channel.isBuffering),
        query,
      },
      setSnapshot
    );
  }, [discovery, enabled, known.radios, query]);

  return {
    ...snapshot,
    isSearching: enabled && snapshot.isSearching,
    retry: () => setDiscovery(createProductionStationDiscovery()),
  };
}
