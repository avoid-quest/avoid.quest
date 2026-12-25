import { describe, expect, test } from "bun:test";

import { Effect } from "effect";

import { handleEpisodeRequest, relayEpisode } from "./episode-relay";
import {
  openList,
  readEpisode,
  readList,
  readWholeList,
  searchShows,
  streamOf,
} from "./source-lists";
import { makeMetadataRuntime } from "./worker-runtime";

const SHOW = "https://radioblackout.org/shows/arsider";
const episodePage = (slug: string) =>
  `https://radioblackout.org/podcast/${slug}/`;
const NTS_SHOW = "https://www.nts.live/shows/flo";

const row = (slug: string, more: object = {}) => ({
  date: "2026-09-24T10:00:00",
  featured_media: { file: "2026/09/cover.jpg" },
  show: { name: "ARSIDER", slug: "arsider" },
  slug,
  title: { rendered: slug.toUpperCase() },
  ...more,
});
const withSound = (slug: string, address: string) =>
  row(slug, { content: { rendered: `<audio src="${address}"></audio>` } });

const json = (body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { headers });

/** Radio BlackOut's and NTS's own services, as far as a test needs them. */
function sites(answers: Record<string, (url: URL, init: Request) => Response>) {
  const asked: string[] = [];
  const answer = (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (/dns-query|\/resolve/.test(url.pathname)) {
      return Promise.resolve(
        json({ Answer: [{ data: "93.184.216.34", type: 1 }], Status: 0 })
      );
    }
    asked.push(request.url);
    const key = Object.keys(answers).find((part) => request.url.includes(part));
    return Promise.resolve(
      key && answers[key]
        ? answers[key](url, request)
        : new Response("gone", { status: 404 })
    );
  };
  const runtime = makeMetadataRuntime(
    Object.assign(answer, { preconnect: () => undefined })
  );
  return { asked, run: runtime.runPromise };
}

const blackout = (episodes: readonly object[]) => ({
  "/podcast?podcastfilter": () =>
    json(episodes, { "x-wp-total": String(episodes.length) }),
  "/podcast?slug": (url: URL) =>
    json(
      episodes.filter(
        (episode) =>
          "slug" in episode && episode.slug === url.searchParams.get("slug")
      )
    ),
  "/podcastfilter?slug": () => json([{ id: 7, name: "ARSIDER" }]),
  "/shows?slug": () => json([{ title: { rendered: "ARSIDER" } }]),
});

/** NTS gives twelve at a time. */
const nts = (total: number, brokenAt = Number.POSITIVE_INFINITY) => ({
  "/shows/flo/episodes": (url: URL) => {
    const offset = Number(url.searchParams.get("offset"));
    return offset >= brokenAt
      ? new Response("broken", { status: 500 })
      : json({
          metadata: { resultset: { count: total } },
          results: Array.from(
            { length: Math.min(12, total - offset) },
            (_, index) => ({
              broadcast: "2026-09-20T10:00:00Z",
              episode_alias: `ep-${offset + index}`,
              name: `Flo ${offset + index}`,
              show_alias: "flo",
            })
          ),
        });
  },
  "/api/v2/shows/flo": () => json({ name: "Flo" }),
});

describe("a list that somebody opens", () => {
  test("a show opens with its name and its episodes, each with its day and cover", async () => {
    const { run } = sites(blackout([row("rol"), row("cane")]));
    const opened = await run(openList(SHOW));
    expect(opened).toMatchObject({ title: "ARSIDER", url: `${SHOW}/` });
    expect(opened.page).toEqual({
      items: ["rol", "cane"].map((slug) => ({
        artist: "",
        id: `radio-shows-radio:${episodePage(slug)}`,
        platform: "radio-shows",
        publishedAt: "2026-09-24T10:00:00",
        thumbnail:
          "https://radioblackout.org/wp-content/uploads/2026/09/cover.jpg",
        title: slug.toUpperCase(),
        type: "episode",
        url: episodePage(slug),
      })),
      total: 2,
    });
  });

  test("a longer list goes on where the page before ended", async () => {
    const { run } = sites(nts(14));
    const { page } = await run(openList(NTS_SHOW));
    expect(page.items).toHaveLength(12);
    expect(page.total).toBe(14);
    const next = await run(readList(NTS_SHOW, page.nextCursor));
    expect(next.items.map(({ title }) => title)).toEqual(["Flo 12", "Flo 13"]);
    expect(next.nextCursor).toBeUndefined();
  });

  test("a search row says the station, the show and the day", async () => {
    const { run } = sites({
      "/podcast?per_page": () => json([row("rol")]),
      "/shows?per_page": () =>
        json([{ slug: "arsider", title: { rendered: "ARSIDER" } }]),
    });
    const found = await run(searchShows("arsider"));
    expect(found.find(({ type }) => type === "episode")).toMatchObject({
      artist: "Radio BlackOut · ARSIDER · 24 Sept 2026",
      title: "ROL",
    });
    expect(found.find(({ type }) => type === "show")).toMatchObject({
      isList: true,
      title: "ARSIDER",
      url: `${SHOW}/`,
    });
  });
});

describe("a whole list", () => {
  test("has every page of it, each track known by its page, and asks for no recording", async () => {
    const { asked, run } = sites(nts(30));
    const { list, tracks } = await run(readWholeList(NTS_SHOW));
    expect(list.title).toBe("Flo");
    expect(tracks).toHaveLength(30);
    expect(tracks[29]).toMatchObject({
      artist: "Flo",
      name: "Flo 29",
      streamUrl: `page:${NTS_SHOW}/episodes/ep-29`,
      url: `${NTS_SHOW}/episodes/ep-29`,
    });
    expect(asked.some((url) => url.includes("/episodes/ep-"))).toBe(false);
  });

  test("is as long as a deck can hold, and no longer", async () => {
    const { run } = sites(nts(510));
    expect((await run(readWholeList(NTS_SHOW))).tracks).toHaveLength(500);
  });

  test("that breaks off keeps what was read", async () => {
    const { run } = sites(nts(30, 24));
    const { tracks } = await run(readWholeList(NTS_SHOW));
    expect(tracks).toHaveLength(24);
  });

  test("that can't be read at all fails", async () => {
    const { run } = sites({});
    const failed = await run(Effect.flip(readWholeList(NTS_SHOW)));
    expect(failed._tag).toBe("NotFound");
  });
});

describe("an episode", () => {
  const own = "https://radioblackout.org/wp-content/uploads/rol.mp3";
  const elsewhere = "https://files.example/rol.mp3";

  test("plays from its station when that lets a page read it, else through Radio", async () => {
    const { run } = sites(
      blackout([withSound("rol", own), withSound("cane", elsewhere)])
    );
    const direct = await run(readEpisode(episodePage("rol")));
    const relayed = await run(readEpisode(episodePage("cane")));
    expect(direct.stream).toEqual({ format: "progressive", url: own });
    expect(direct.item?.creator?.name).toBe("ARSIDER");
    expect(relayed.stream).toEqual({
      format: "progressive",
      url: `/api/episode?${new URLSearchParams({ url: episodePage("cane") })}`,
    });
  });

  test("on Mixcloud plays its better stream", () => {
    const browser = { canvas: "no", playable: "yes", webAudio: "yes" } as const;
    const file = {
      browser,
      protocol: "progressive",
      url: "https://stream4.mixcloud.com/a.m4a",
    } as const;
    const hls = {
      browser,
      protocol: "hls",
      url: "https://audio4.mixcloud.stream/a/index.m3u8",
    } as const;
    const delivery = { source: "radio", url: episodePage("mix") };
    expect(
      streamOf({ ...delivery, audio: [file, hls], primary: file }, delivery.url)
    ).toEqual({ format: "hls", url: hls.url });
  });
});

describe("Radio's relay", () => {
  const recording = "https://files.example/cane.mp3";
  const answers = {
    ...blackout([withSound("cane", recording)]),
    "files.example": (_url: URL, request: Request) => {
      const part = request.headers.get("range") === "bytes=4-5";
      return new Response(part ? "so" : "all of the sound", {
        headers: {
          ...(part ? { "content-range": "bytes 4-5/900" } : {}),
          "content-type": "audio/mpeg",
          "set-cookie": "station=1",
        },
        status: part ? 206 : 200,
      });
    },
  };

  test("passes on the part that was asked for, and none of the station's cookies", async () => {
    const { run } = sites(answers);
    const part = await run(relayEpisode(episodePage("cane"), "bytes=4-5"));
    expect(part.status).toBe(206);
    expect(await part.text()).toBe("so");
    expect(part.headers.get("content-range")).toBe("bytes 4-5/900");
    expect(part.headers.get("accept-ranges")).toBe("bytes");
    expect(part.headers.get("set-cookie")).toBeNull();
    const whole = await run(relayEpisode(episodePage("cane"), null));
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe("all of the sound");
  });

  test("is no proxy: an address that is no episode reaches nobody", async () => {
    const { asked, run } = sites(answers);
    for (const page of ["", recording, "https://example.com/podcast/cane/"]) {
      const refused = await run(relayEpisode(page, null));
      expect(refused.status).toBe(400);
    }
    expect(asked).toEqual([]);
  });

  test("is for Radio's own page: another site's listeners get nothing", async () => {
    const answer = await handleEpisodeRequest(
      new Request(`https://radio.example/api/episode?url=${episodePage("a")}`, {
        headers: {
          "cf-connecting-ip": "203.0.113.10",
          "sec-fetch-site": "cross-site",
        },
      }),
      { "proxy-rate-limit": { limit: async () => ({ success: true }) } }
    );
    expect(answer.status).toBe(403);
  });

  test("says that a station is gone, and that isn't kept", async () => {
    const { run } = sites(blackout([]));
    const gone = await run(relayEpisode(episodePage("cane"), null));
    expect(gone.status).toBe(404);
    expect(gone.headers.get("cache-control")).toBe("no-store");
  });
});
