import { afterEach, expect, jest, mock, test } from "bun:test";

import type { Radio } from "@/lib/audio";
import type { UnifiedSearchResult } from "@/lib/platform-types";
import { createStationDiscovery } from "@/lib/stations/station-discovery";
import type { StationDiscoveryCandidate } from "@/lib/stations/station-discovery";
import { standIn } from "@/lib/test-values";

import { createSourceSearchWorkflow } from "./source-search-workflow";
import type { SourceSearchResult } from "./source-search-workflow";

const radio = (name: string): Radio => ({
  enabled: true,
  name,
  streamUrl: `https://radio.example/${name}`,
});

afterEach(() => {
  jest.useRealTimers();
});

const candidate = (
  source: StationDiscoveryCandidate["source"]
): StationDiscoveryCandidate => ({
  key: source,
  radio: radio(`Ambient ${source}`),
  source,
});

function setup() {
  const searchPlatform = mock(({ platform }: { platform: string }) =>
    Promise.resolve([
      standIn<UnifiedSearchResult>({
        artist: platform,
        id: platform,
        platform,
        title: "Ambient track",
        type: "track",
        url: `https://example.com/${platform}`,
      }),
    ])
  );
  const radioBrowser = {
    search: mock(() => Promise.resolve([candidate("radio-browser")])),
  };
  const radioGarden = {
    search: mock(() => Promise.resolve([candidate("radio-garden")])),
  };
  const streamProbe = {
    prepare: mock((value: StationDiscoveryCandidate) => Promise.resolve(value)),
  };
  const workflow = createSourceSearchWorkflow({
    createDiscovery: (platform) =>
      createStationDiscovery({
        radioBrowser:
          platform === "all" || platform === "radio-browser"
            ? radioBrowser
            : { search: () => Promise.resolve([]) },
        radioGarden:
          platform === "all" || platform === "radiogarden"
            ? radioGarden
            : { search: () => Promise.resolve([]) },
        streamProbe,
      }),
    searchPlatform,
  });
  return { radioBrowser, radioGarden, searchPlatform, streamProbe, workflow };
}

test("All fans out to every searchable source and includes known stations with verified directory radios", async () => {
  const fixture = setup();
  const progress = mock((_results: SourceSearchResult[]) => undefined);
  const saved = radio("Ambient saved");
  const results = await fixture.workflow.search(
    {
      knownStations: [saved],
      onProgress: progress,
      platform: "all",
      query: "Ambient",
    },
    new AbortController().signal
  );
  expect(
    fixture.searchPlatform.mock.calls.map(([params]) => params.platform)
  ).toEqual(["radio-shows", "bandcamp", "mixcloud", "soundcloud", "youtube"]);
  expect(fixture.radioBrowser.search).toHaveBeenCalledTimes(1);
  expect(fixture.radioGarden.search).toHaveBeenCalledTimes(1);
  expect(fixture.streamProbe.prepare).toHaveBeenCalledTimes(2);
  expect(new Set(results.map((result) => result.platform))).toEqual(
    new Set([
      "radio-shows",
      "bandcamp",
      "mixcloud",
      "soundcloud",
      "youtube",
      "radiogarden",
      "radio-browser",
      "local",
    ])
  );
  expect(results.find((result) => result.platform === "local")?.radio).toBe(
    saved
  );
  expect(
    progress.mock.calls.some(
      ([partial]) =>
        partial.some((result) => result.platform === "bandcamp") &&
        !partial.some((result) => result.platform === "radio-browser")
    )
  ).toBe(true);
});

test("a directory filter searches only that directory", async () => {
  const fixture = setup();
  const results = await fixture.workflow.search(
    {
      knownStations: [radio("Ambient saved")],
      platform: "radio-browser",
      query: "Ambient",
    },
    new AbortController().signal
  );
  expect(fixture.searchPlatform).not.toHaveBeenCalled();
  expect(fixture.radioGarden.search).not.toHaveBeenCalled();
  expect(results.map((result) => result.platform)).toEqual(["radio-browser"]);
});

test("aborting a search suppresses late platform results and stops directory work", async () => {
  const fixture = setup();
  const late = Promise.withResolvers<[]>();
  fixture.searchPlatform.mockImplementation(() => late.promise);
  const controller = new AbortController();
  const progress = mock(() => undefined);
  const pending = fixture.workflow.search(
    { onProgress: progress, platform: "bandcamp", query: "old" },
    controller.signal
  );
  controller.abort();
  late.resolve([]);
  await expect(pending).rejects.toBeDefined();
  expect(progress).not.toHaveBeenCalled();
  expect(fixture.radioBrowser.search).not.toHaveBeenCalled();
});

test("one failing platform preserves other platforms and stations", async () => {
  const fixture = setup();
  const original = fixture.searchPlatform.getMockImplementation();
  if (!original) {
    throw new Error("Missing search implementation");
  }
  fixture.searchPlatform.mockImplementation((params) =>
    params.platform === "bandcamp"
      ? Promise.reject(new Error("offline"))
      : original(params)
  );
  const results = await fixture.workflow.search(
    { platform: "all", query: "Ambient" },
    new AbortController().signal
  );
  expect(results.some((result) => result.platform === "youtube")).toBe(true);
  expect(results.some((result) => result.platform === "radio-browser")).toBe(
    true
  );
});

test("passes the search abort signal to provider adapters", async () => {
  const controller = new AbortController();
  let received: AbortSignal | undefined;
  const workflow = createSourceSearchWorkflow({
    createDiscovery: () => ({ search: () => () => undefined }),
    searchPlatform: (_params, signal) => {
      received = signal;
      return Promise.resolve([]);
    },
  });
  await workflow.search(
    { platform: "bandcamp", query: "test" },
    controller.signal
  );
  expect(received).toBe(controller.signal);
});

test("directory failures are reported with available results and reject an otherwise empty search", async () => {
  const failures: string[][] = [];
  const workflow = createSourceSearchWorkflow({
    createDiscovery: () =>
      createStationDiscovery({
        radioBrowser: {
          search: () => Promise.reject(new Error("offline")),
        },
        radioGarden: { search: () => Promise.resolve([]) },
        streamProbe: { prepare: () => Promise.resolve(null) },
      }),
    searchPlatform: () => Promise.resolve([]),
  });
  const params = {
    onDirectoryFailure: (sources: string[]) => {
      failures.push(sources);
    },
    platform: "all" as const,
    query: "Ambient",
  };
  const available = await workflow.search(
    { ...params, knownStations: [radio("Ambient saved")] },
    new AbortController().signal
  );
  expect(available.map((result) => result.platform)).toEqual(["local"]);
  expect(failures.at(-1)).toEqual(["radio-browser"]);
  await expect(
    workflow.search(params, new AbortController().signal)
  ).rejects.toThrow("reach the station directory");
});

test("the first row is kept for a show, which stations tell last", async () => {
  jest.useFakeTimers();
  const fixture = setup();
  const original = fixture.searchPlatform.getMockImplementation();
  /** `answer` is what the shows say once the stations are asked, too. */
  const search = async (answer: () => void) => {
    const asked = Promise.withResolvers<void>();
    const steps: string[][] = [];
    fixture.searchPlatform.mockImplementation(async (params) => {
      if (params.platform === "radio-shows") {
        await asked.promise;
        answer();
      }
      return (await original?.(params)) ?? [];
    });
    const searching = fixture.workflow.search(
      {
        onProgress: (partial) => {
          const [first] = partial;
          if (first) {
            steps.push([first.isPending ? "empty" : first.platform, first.id]);
          }
        },
        platform: "all",
        query: "Ambient",
      },
      new AbortController().signal
    );
    await jest.advanceTimersByTimeAsync(300);
    asked.resolve();
    const results = await searching;
    return { first: results[0], steps };
  };

  const late = await search(() => undefined);
  expect(late.steps[0]).toEqual(["empty", "leading-show"]);
  expect(late.steps.at(-1)).toEqual(["radio-shows", "leading-show"]);
  expect(late.first).toMatchObject({ title: "Ambient track" });

  const silent = await search(() => {
    throw new Error("offline");
  });
  expect(silent.steps[0]).toEqual(["empty", "leading-show"]);
  expect(silent.steps.at(-1)?.[0]).toBe("bandcamp");
  expect(silent.first?.platform).toBe("bandcamp");
});
