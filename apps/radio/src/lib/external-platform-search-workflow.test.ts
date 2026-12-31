import { describe, expect, mock, test } from "bun:test";

import { createExternalPlatformSearchWorkflow } from "./external-platform-search-workflow";

describe("createExternalPlatformSearchWorkflow", () => {
  test("returns successful provider results when one all-platform provider fails", async () => {
    const reportProviderError = mock(() => undefined);
    const workflow = createExternalPlatformSearchWorkflow({
      adapters: {
        bandcamp: {
          search: mock(() =>
            Promise.resolve([
              {
                artist: "Bandcamp Artist",
                id: "bc-1",
                title: "Bandcamp Track",
                type: "track" as const,
                url: "https://artist.bandcamp.com/track/one",
              },
            ])
          ),
        },
        radiogarden: {
          search: mock(() =>
            Promise.resolve([
              {
                channelId: "rg1",
                countryTitle: "Japan",
                placeTitle: "Tokyo",
                subtitle: "Live",
                title: "Garden Radio",
                url: "https://radio.garden/listen/garden/rg1",
              },
            ])
          ),
        },
        soundcloud: {
          search: mock(() =>
            Promise.reject(new Error("SoundCloud unavailable"))
          ),
        },
        youtube: {
          search: mock(() =>
            Promise.resolve([
              {
                author: "YouTube Artist",
                title: "YouTube Track",
                videoId: "yt1",
              },
            ])
          ),
        },
      },
      reportProviderError,
    });

    const results = await workflow.search({
      platform: "all",
      query: "ambient",
    });

    expect(results.map((result) => result.platform)).toEqual([
      "bandcamp",
      "radiogarden",
      "youtube",
    ]);
    expect(results[0]).toMatchObject({
      id: "bc-bc-1",
      title: "Bandcamp Track",
    });
    expect(results[1]).toMatchObject({
      artist: "Tokyo, Japan",
      id: "rg-rg1",
    });
    expect(results[2]).toMatchObject({
      id: "yt-yt1",
      url: "https://youtube.com/watch?v=yt1",
    });
    expect(reportProviderError).toHaveBeenCalledWith(
      "soundcloud",
      expect.any(Error)
    );
  });

  test("passes provider-specific filters to individual provider searches", async () => {
    const bandcampSearch = mock(() => Promise.resolve([]));
    const youtubeSearch = mock(() => Promise.resolve([]));
    const workflow = createExternalPlatformSearchWorkflow({
      adapters: {
        bandcamp: { search: bandcampSearch },
        radiogarden: { search: mock(() => Promise.resolve([])) },
        soundcloud: { search: mock(() => Promise.resolve([])) },
        youtube: { search: youtubeSearch },
      },
    });

    await workflow.search({
      bandcampFilter: "a",
      platform: "bandcamp",
      query: " albums ",
    });
    await workflow.search({
      platform: "youtube",
      query: "videos",
      youtubeFilter: "videos",
    });

    expect(bandcampSearch).toHaveBeenCalledWith("albums", "a", undefined);
    expect(youtubeSearch).toHaveBeenCalledWith("videos", "videos", undefined);
  });

  test("uses all-platform default filters for providers that support filters", async () => {
    const bandcampSearch = mock(() => Promise.resolve([]));
    const youtubeSearch = mock(() => Promise.resolve([]));
    const workflow = createExternalPlatformSearchWorkflow({
      adapters: {
        bandcamp: { search: bandcampSearch },
        radiogarden: { search: mock(() => Promise.resolve([])) },
        soundcloud: { search: mock(() => Promise.resolve([])) },
        youtube: { search: youtubeSearch },
      },
    });

    await workflow.search({
      bandcampFilter: "a",
      platform: "all",
      query: " all platforms ",
      youtubeFilter: "videos",
    });

    expect(bandcampSearch).toHaveBeenCalledWith(
      "all platforms",
      "t",
      undefined
    );
    expect(youtubeSearch).toHaveBeenCalledWith(
      "all platforms",
      "songs",
      undefined
    );
  });

  test("interleaves all-platform results by provider and appends overflow", async () => {
    const workflow = createExternalPlatformSearchWorkflow({
      adapters: {
        bandcamp: {
          search: mock(() =>
            Promise.resolve(
              Array.from({ length: 9 }, (_, index) => ({
                artist: "Bandcamp Artist",
                id: `bc-${index}`,
                title: `Bandcamp ${index}`,
                type: "track" as const,
                url: `https://bandcamp.example/${index}`,
              }))
            )
          ),
        },
        radiogarden: {
          search: mock(() =>
            Promise.resolve([
              {
                channelId: "rg1",
                countryTitle: "Japan",
                placeTitle: "Tokyo",
                subtitle: "Live",
                title: "Garden Radio",
                url: "https://radio.garden/listen/garden/rg1",
              },
            ])
          ),
        },
        soundcloud: {
          search: mock(() =>
            Promise.resolve([
              {
                artist: "Cloud Artist",
                duration: 120,
                id: "sc1",
                title: "Cloud Track",
                url: "https://soundcloud.com/cloud/track",
              },
            ])
          ),
        },
        youtube: {
          search: mock(() =>
            Promise.resolve([
              {
                author: "Video Artist",
                title: "Video Track",
                videoId: "yt1",
              },
            ])
          ),
        },
      },
    });

    const results = await workflow.search({
      platform: "all",
      query: "ambient",
    });

    expect(results.slice(0, 4).map((result) => result.platform)).toEqual([
      "bandcamp",
      "radiogarden",
      "soundcloud",
      "youtube",
    ]);
    expect(results.at(-1)).toMatchObject({
      id: "bc-bc-8",
      platform: "bandcamp",
    });
  });

  test("reports single-platform provider failures and short-circuits pre-aborted searches", async () => {
    const reportProviderError = mock(() => undefined);
    const youtubeSearch = mock(() =>
      Promise.reject(new Error("YouTube outage"))
    );
    const workflow = createExternalPlatformSearchWorkflow({
      adapters: {
        bandcamp: { search: mock(() => Promise.resolve([])) },
        radiogarden: { search: mock(() => Promise.resolve([])) },
        soundcloud: { search: mock(() => Promise.resolve([])) },
        youtube: { search: youtubeSearch },
      },
      reportProviderError,
    });

    await expect(
      workflow.search({ platform: "youtube", query: "ambient" })
    ).rejects.toThrow("YouTube outage");
    expect(reportProviderError).toHaveBeenCalledWith(
      "youtube",
      expect.any(Error)
    );

    youtubeSearch.mockClear();
    const controller = new AbortController();
    controller.abort(new Error("cancelled"));
    await expect(
      workflow.search(
        { platform: "youtube", query: "ambient" },
        controller.signal
      )
    ).rejects.toThrow("cancelled");
    expect(youtubeSearch).not.toHaveBeenCalled();
  });
});
