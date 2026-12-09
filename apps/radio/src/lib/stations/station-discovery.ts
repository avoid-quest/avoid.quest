import { captureError } from "@avoid.quest/error";

import type { Radio } from "@/lib/audio";

const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_RESULT_LIMIT = 8;
const MAX_CONCURRENT_AUDIO_PROBES = 2;
const GENERIC_SEARCH_TERMS = new Set(["am", "fm", "radio", "station"]);
const TRAILING_SLASH_PATTERN = /\/$/;

export type StationDiscoverySource = "local" | "radio-browser" | "radio-garden";

export type StationDiscoveryCandidate = {
  country?: string;
  description?: string;
  key: string;
  location?: string;
  logoUrl?: string;
  radio: Radio;
  source: Exclude<StationDiscoverySource, "local">;
};

type StationDiscoveryAction =
  | { radio: Radio; type: "local" }
  | { radio: Radio; type: "radio-browser" }
  | { radio: Radio; type: "radio-garden" };

export type StationDiscoveryResult = {
  action: StationDiscoveryAction;
  country?: string;
  description?: string;
  key: string;
  location?: string;
  logoUrl?: string;
  name: string;
  sources: StationDiscoverySource[];
};

export type StationDiscoverySnapshot = {
  duplicateCount: number;
  failedSources?: Exclude<StationDiscoverySource, "local">[];
  isSearching: boolean;
  results: StationDiscoveryResult[];
};

export type StationDirectoryAdapter = {
  search: (
    query: string,
    options: { limit: number; signal: AbortSignal }
  ) => Promise<StationDiscoveryCandidate[]>;
};

type StationStreamProbeAdapter = {
  prepare: (
    candidate: StationDiscoveryCandidate,
    signal: AbortSignal
  ) => Promise<StationDiscoveryCandidate | null>;
};

export type StationDiscoveryAdapters = {
  radioBrowser: StationDirectoryAdapter;
  radioGarden: StationDirectoryAdapter;
  streamProbe: StationStreamProbeAdapter;
};

export type StationDiscoveryInput = {
  knownStations: readonly Radio[];
  playbackNeedsNetwork?: boolean;
  query: string;
};

export type StationDiscovery = {
  search: (
    input: StationDiscoveryInput,
    publish: (snapshot: StationDiscoverySnapshot) => void
  ) => () => void;
};

type NetworkInformationNavigator = Navigator & {
  connection?: {
    effectiveType?: string;
    saveData?: boolean;
  };
};

function preferredAudioProbeConcurrency(): number {
  if (audioProbeThrottled) {
    return 1;
  }
  if (typeof navigator === "undefined") {
    return MAX_CONCURRENT_AUDIO_PROBES;
  }
  const { connection } = navigator as NetworkInformationNavigator;
  return connection?.saveData === true ||
    connection?.effectiveType?.endsWith("2g") === true
    ? 1
    : MAX_CONCURRENT_AUDIO_PROBES;
}

const pendingAudioProbes: (() => void)[] = [];
let activeAudioProbeCount = 0;
/** While playback is loading or buffering, probe one stream at a time. */
let audioProbeThrottled = false;

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("Search aborted", "AbortError");
}

function stopWaitingOnAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(abortReason(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      cleanup();
      reject(abortReason(signal));
    };
    const cleanup = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        cleanup();
        reject(error);
      }
    );
  });
}

function drainAudioProbeQueue(): void {
  const concurrency = preferredAudioProbeConcurrency();
  // oxlint-disable-next-line no-unmodified-loop-condition -- invoked probe starter synchronously increments activeAudioProbeCount
  while (activeAudioProbeCount < concurrency && pendingAudioProbes.length > 0) {
    pendingAudioProbes.shift()?.();
  }
}

function scheduleAudioProbe<T>(
  probe: () => Promise<T>,
  signal: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let started = false;
    const abort = () => {
      if (!(settled || started)) {
        settled = true;
        reject(abortReason(signal));
      }
    };
    const start = () => {
      if (settled) {
        drainAudioProbeQueue();
        return;
      }
      started = true;
      signal.removeEventListener("abort", abort);
      activeAudioProbeCount += 1;
      let pending: Promise<T>;
      try {
        pending = probe();
      } catch (error) {
        pending = Promise.reject(error);
      }
      stopWaitingOnAbort(pending, signal).then(resolve, reject);
      const releasePhysicalSlot = () => {
        activeAudioProbeCount -= 1;
        drainAudioProbeQueue();
      };
      pending.then(releasePhysicalSlot, releasePhysicalSlot);
    };

    if (signal.aborted) {
      reject(abortReason(signal));
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    pendingAudioProbes.push(start);
    drainAudioProbeQueue();
  });
}

function toLocalResult(radio: Radio): StationDiscoveryResult {
  return {
    action: { radio, type: "local" },
    country: radio.countryTitle,
    description: radio.description,
    key: `local:${radio.id ?? radio.streamUrl}`,
    location: radio.placeTitle,
    logoUrl: radio.logoUrl,
    name: radio.name,
    sources: ["local"],
  };
}

function toRemoteResult(
  candidate: StationDiscoveryCandidate
): StationDiscoveryResult {
  return {
    action:
      candidate.source === "radio-browser"
        ? { radio: candidate.radio, type: "radio-browser" }
        : { radio: candidate.radio, type: "radio-garden" },
    country: candidate.country,
    description: candidate.description,
    key: candidate.key,
    location: candidate.location,
    logoUrl: candidate.logoUrl,
    name: candidate.radio.name,
    sources: [candidate.source],
  };
}

function normalizeSearchText(value: string | undefined): string {
  return (
    value
      ?.normalize("NFKD")
      .replaceAll(/\p{M}/gu, "")
      .toLocaleLowerCase()
      .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
      .trim() ?? ""
  );
}

function filterKnownStations(
  stations: readonly Radio[],
  query: string
): Radio[] {
  const terms = normalizeSearchText(query).split(" ").filter(Boolean);
  return stations.filter((station) => {
    const searchText = normalizeSearchText(
      [
        station.name,
        station.description,
        station.placeTitle,
        station.countryTitle,
      ]
        .filter(Boolean)
        .join(" ")
    );
    return terms.every((term) => searchText.includes(term));
  });
}

function hasSafeStreamUrl(candidate: StationDiscoveryCandidate): boolean {
  try {
    const url = new URL(candidate.radio.streamUrl);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function normalizedStreamUrl(result: StationDiscoveryResult): string {
  try {
    const url = new URL(result.action.radio.streamUrl);
    url.hash = "";
    return url.toString().replace(TRAILING_SLASH_PATTERN, "");
  } catch {
    return "";
  }
}

function crossProviderIdentity(result: StationDiscoveryResult): string | null {
  if (result.action.type === "local") {
    return null;
  }
  const country = normalizeSearchText(result.country);
  const location = normalizeSearchText(result.location);
  return country && location
    ? JSON.stringify([normalizeSearchText(result.name), country, location])
    : null;
}

type MergeEntry = { index: number; result: StationDiscoveryResult };

function earliestCrossProviderMatch(
  candidate: StationDiscoveryResult,
  entries: Map<StationDiscoveryAction["type"], MergeEntry> | undefined,
  urlMatch: MergeEntry | undefined
): MergeEntry | undefined {
  let match = urlMatch;
  for (const [source, entry] of entries ?? []) {
    if (
      source !== candidate.action.type &&
      (!match || entry.index < match.index)
    ) {
      match = entry;
    }
  }
  return match;
}

function mergeResults(
  candidates: StationDiscoveryResult[]
): StationDiscoveryResult[] {
  const merged: StationDiscoveryResult[] = [];
  const byUrl = new Map<string, MergeEntry>();
  const byIdentity = new Map<
    string,
    Map<StationDiscoveryAction["type"], MergeEntry>
  >();
  for (const candidate of candidates) {
    const streamUrl = normalizedStreamUrl(candidate);
    const identity = crossProviderIdentity(candidate);
    const urlMatch = streamUrl ? byUrl.get(streamUrl) : undefined;
    const identities = identity ? byIdentity.get(identity) : undefined;
    const duplicate = earliestCrossProviderMatch(
      candidate,
      identities,
      urlMatch
    );
    if (duplicate) {
      duplicate.result.sources = [
        ...new Set([...duplicate.result.sources, ...candidate.sources]),
      ];
      continue;
    }
    const result = { ...candidate, sources: [...candidate.sources] };
    const entry = { index: merged.length, result };
    merged.push(result);
    if (streamUrl && !byUrl.has(streamUrl)) {
      byUrl.set(streamUrl, entry);
    }
    if (identity) {
      const entries = identities ?? new Map();
      if (!entries.has(candidate.action.type)) {
        entries.set(candidate.action.type, entry);
      }
      byIdentity.set(identity, entries);
    }
  }
  return merged;
}

function snapshot(
  results: StationDiscoveryResult[],
  isSearching: boolean,
  query: string,
  failedSources: Exclude<StationDiscoverySource, "local">[] = []
): StationDiscoverySnapshot {
  const mergedResults = mergeResults(results);
  const significantTerms = normalizeSearchText(query)
    .split(" ")
    .filter((term) => term && !GENERIC_SEARCH_TERMS.has(term));
  const relevantResults = mergedResults.filter((result) => {
    if (significantTerms.length === 0) {
      return true;
    }
    const searchText = normalizeSearchText(
      [result.name, result.location, result.country, result.description]
        .filter(Boolean)
        .join(" ")
    );
    return significantTerms.every((term) => searchText.includes(term));
  });
  return {
    duplicateCount: results.length - mergedResults.length,
    ...(failedSources.length > 0 ? { failedSources: [...failedSources] } : {}),
    isSearching,
    results: relevantResults.slice(0, SEARCH_RESULT_LIMIT),
  };
}

export function setStationDiscoveryPlaybackNeedsNetwork(
  needsNetwork: boolean
): void {
  audioProbeThrottled = needsNetwork;
  drainAudioProbeQueue();
}

export function createStationDiscovery(
  adapters: StationDiscoveryAdapters
): StationDiscovery {
  let generation = 0;
  let activeController: AbortController | null = null;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  /** Directory results from the previous query, kept on screen while the next one loads. */
  let previousRemoteResults: StationDiscoveryResult[] = [];

  return {
    search(input, publish) {
      generation += 1;
      const requestGeneration = generation;
      activeController?.abort();
      if (debounce) {
        clearTimeout(debounce);
      }

      const query = input.query.trim();
      const localResults = filterKnownStations(input.knownStations, query).map(
        toLocalResult
      );
      if (query.length < 2) {
        previousRemoteResults = [];
        publish(snapshot(localResults, false, query));
        return () => undefined;
      }
      setStationDiscoveryPlaybackNeedsNetwork(
        input.playbackNeedsNetwork === true
      );

      const staleRemoteResults = previousRemoteResults;
      publish(snapshot([...localResults, ...staleRemoteResults], true, query));
      const controller = new AbortController();
      activeController = controller;
      debounce = setTimeout(() => {
        let pendingProviderCount = 2;
        const failedSources: Exclude<StationDiscoverySource, "local">[] = [];
        const providerResults: Record<
          Exclude<StationDiscoverySource, "local">,
          StationDiscoveryResult[]
        > = { "radio-browser": [], "radio-garden": [] };

        const isCurrent = () =>
          !controller.signal.aborted && requestGeneration === generation;

        const publishCurrent = () => {
          const fresh = [
            ...providerResults["radio-browser"],
            ...providerResults["radio-garden"],
          ];
          const searching = pendingProviderCount > 0;
          previousRemoteResults = fresh;
          publish(
            snapshot(
              [
                ...localResults,
                ...fresh,
                ...(searching ? staleRemoteResults : []),
              ],
              searching,
              query,
              failedSources
            )
          );
        };

        const loadProvider = async (
          source: Exclude<StationDiscoverySource, "local">,
          adapter: StationDirectoryAdapter
        ): Promise<void> => {
          let candidates: StationDiscoveryCandidate[];
          try {
            candidates = await adapter.search(query, {
              limit: 10,
              signal: controller.signal,
            });
          } catch (error) {
            if (isCurrent()) {
              failedSources.push(source);
              captureError(error, {
                operation: "searchStationDirectory",
                surface: "ui",
                tags: { searchPlatform: source },
              });
            }
            return;
          }
          const safeCandidates = candidates.filter(hasSafeStreamUrl);
          const scheduleProbes = async (
            index = 0,
            scheduled: Promise<unknown>[] = []
          ): Promise<Promise<unknown>[]> => {
            const candidate = safeCandidates[index];
            if (!candidate) {
              return scheduled;
            }
            scheduled.push(
              scheduleAudioProbe(
                () =>
                  adapters.streamProbe.prepare(candidate, controller.signal),
                controller.signal
              )
                .then((prepared) => {
                  // Show each playable station as soon as it is verified.
                  if (prepared && isCurrent()) {
                    providerResults[source].push(toRemoteResult(prepared));
                    publishCurrent();
                  }
                })
                .catch(() => undefined)
            );
            await Promise.resolve();
            return scheduleProbes(index + 1, scheduled);
          };
          const probes = await scheduleProbes();
          await Promise.all(probes);
        };

        const settleProvider = async (
          source: Exclude<StationDiscoverySource, "local">,
          adapter: StationDirectoryAdapter
        ) => {
          await loadProvider(source, adapter);
          if (!isCurrent()) {
            return;
          }
          pendingProviderCount -= 1;
          publishCurrent();
        };

        settleProvider("radio-browser", adapters.radioBrowser).catch(
          () => undefined
        );
        settleProvider("radio-garden", adapters.radioGarden).catch(
          () => undefined
        );
      }, SEARCH_DEBOUNCE_MS);

      return () => {
        if (requestGeneration !== generation) {
          return;
        }
        generation += 1;
        clearTimeout(debounce);
        controller.abort();
      };
    },
  };
}
