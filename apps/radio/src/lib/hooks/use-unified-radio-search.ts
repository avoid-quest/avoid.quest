import { useSelector } from "@tanstack/react-store";
import { useEffect, useState } from "react";

import type { Radio } from "@/lib/audio";
import {
  asLeftOver,
  setStationDiscoveryPlaybackNeedsNetwork,
} from "@/lib/stations/station-discovery";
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
  const playbackNeedsNetwork = useSelector(playbackRuntimeStore, (state) =>
    Object.values(state.channels).some(
      (channel) => channel.isLoading || channel.isBuffering
    )
  );
  const [discovery, setDiscovery] = useState(createProductionStationDiscovery);
  const [found, setFound] = useState({ query: "", snapshot: INITIAL_SNAPSHOT });
  const { snapshot } = found;
  const localRadiosSignature = JSON.stringify(localRadios);
  // A new list of the same stations doesn't search again.
  const [known, setKnown] = useState({
    radios: localRadios,
    signature: localRadiosSignature,
  });
  if (known.signature !== localRadiosSignature) {
    setKnown({ radios: localRadios, signature: localRadiosSignature });
  }

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the search for stations, whose tries wait while the player needs the line
  useEffect(() => {
    setStationDiscoveryPlaybackNeedsNetwork(playbackNeedsNetwork);
  }, [playbackNeedsNetwork]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the search for stations, which goes on by itself and ends with what it was for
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
      (next) => setFound({ query, snapshot: next })
    );
  }, [discovery, enabled, known.radios, query]);

  return {
    ...snapshot,
    isSearching: enabled && snapshot.isSearching,
    results:
      found.query === query
        ? snapshot.results
        : snapshot.results.map(asLeftOver),
    retry: () => setDiscovery(createProductionStationDiscovery()),
  };
}
