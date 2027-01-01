import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  jest,
  spyOn,
  test,
} from "bun:test";

import type { Radio } from "@/lib/audio";
import * as search from "@/lib/hooks/use-external-search";
import { unanswered } from "@/lib/metadata/test-network";
import * as loaders from "@/lib/node-source-loaders";
import type { UnifiedSearchResult } from "@/lib/platform-types";
import { standIn } from "@/lib/test-values";

import {
  findVersions,
  loadBestVersion,
  openVersion,
  platformOf,
} from "./find-versions";

const SONG = { artist: "Aphex Twin", title: "Xtal" };
/** What the platforms are asked for. */
let typed = "";

/** The streams that are being opened right now. */
const opening = new Set<unknown>();
let onOpening: () => void = () => undefined;
const open = (stream: unknown) => {
  opening.add(stream);
  onOpening();
};
const shut = (stream: unknown) => {
  opening.delete(stream);
  onOpening();
};
const untilOpening = (count: number) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  onOpening = () => {
    if (opening.size === count) {
      resolve();
    }
  };
  onOpening();
  return promise;
};
/** More than a stream gets to open. */
const giveUp = async () => {
  await untilOpening(1);
  await jest.advanceTimersByTimeAsync(6000);
};

/** A playlist of three parts, or of a preview. */
const server = Bun.serve({
  fetch: async ({ signal: gone, url }) => {
    if (url.endsWith("/never.m3u8")) {
      open(url);
      await unanswered(gone).catch(() => undefined);
      shut(url);
    }
    if (url.endsWith("/gone.m3u8")) {
      return new Response("", { status: 403 });
    }
    const part = url.endsWith("/preview.m3u8") ? "10.0" : "98.5";
    return new Response(`#EXTM3U\n${`#EXTINF:${part},\npart.ts\n`.repeat(3)}`);
  },
  port: 0,
});
afterAll(() => server.stop(true));

/** What a browser does with an address: its length, an error, or nothing at all. */
class FakeAudio {
  duration = 0;
  muted = false;
  readonly #listeners = new Map<string, () => void>();
  addEventListener(type: string, listener: () => void) {
    this.#listeners.set(type, listener);
  }
  get src() {
    return "";
  }
  set src(url: string) {
    const [, what] = url.split("#");
    expect(this.muted).toBe(true);
    open(this);
    if (what === "never") {
      return;
    }
    this.duration = Number(what);
    queueMicrotask(
      this.#listeners.get(what === "broken" ? "error" : "loadedmetadata") ??
        (() => {})
    );
  }
  load() {}
  removeAttribute() {
    shut(this);
  }
}

type Platform = "bandcamp" | "soundcloud" | "youtube";
type Uploads = Upload[] | Error | Promise<Upload[]>;
type Upload = {
  seconds?: number;
  stream?: string;
  streamable?: boolean;
  uploader?: string;
};
/** The lengths that the platforms tell with a stream. */
let lengths: Record<string, number> = {};
/** `videos`: what YouTube has there, when it isn't the same as among its songs. */
let uploads: Partial<Record<Platform | "videos", Uploads>> = {};
const originalAudio = Object.getOwnPropertyDescriptor(globalThis, "Audio");
const restore: (() => void)[] = [];
const signal = () => new AbortController().signal;

beforeEach(() => {
  Object.defineProperty(globalThis, "Audio", {
    configurable: true,
    value: FakeAudio,
  });
  const searching = spyOn(
    search.externalPlatformSearchWorkflow,
    "search"
  ).mockImplementation(async ({ platform, query, youtubeFilter }) => {
    expect(query).toBe(typed);
    const all = Object.entries(uploads).find(
      ([name]) => name === platform
    )?.[1];
    const { videos = all } = uploads;
    const isVideo = youtubeFilter === "videos";
    const found = (await (isVideo ? videos : all)) ?? [];
    if (found instanceof Error) {
      throw found;
    }
    return found.map(
      ({ seconds, stream, streamable, uploader = "Aphex Twin" }, index) =>
        standIn<UnifiedSearchResult>({
          artist: uploader,
          duration: seconds,
          id: `${platform}-${index}`,
          platform,
          streamable,
          title: uploader === "Aphex Twin" ? "Xtal" : "Aphex Twin - Xtal",
          type: "track",
          url: `${isVideo && uploads.videos ? "videos" : platform}-${index}|${stream ?? ""}`,
        })
    );
  });
  opening.clear();
  lengths = {};
  typed = "Aphex Twin Xtal";
  const loading = spyOn(loaders, "loadSourceUrl").mockImplementation((url) => {
    const [name = "", streamUrl = ""] = url.split("|");
    if (!streamUrl) {
      return Promise.resolve({
        error: "SoundCloud track has no playable transcodings",
      });
    }
    const isHls = streamUrl.endsWith(".m3u8");
    return Promise.resolve({
      radio: standIn<Radio>({
        name,
        platformMetadata: {
          duration: lengths[name],
          platform: name.split("-")[0],
        },
        streamFormat: isHls ? "hls" : "progressive",
        streamUrl: isHls ? `${server.url.origin}/${streamUrl}` : streamUrl,
      }),
    });
  });
  restore.push(
    () => searching.mockRestore(),
    () => loading.mockRestore()
  );
});
afterEach(() => {
  jest.useRealTimers();
  for (const undo of restore.splice(0)) {
    undo();
  }
  if (originalAudio) {
    Object.defineProperty(globalThis, "Audio", originalAudio);
  } else {
    Reflect.deleteProperty(globalThis, "Audio");
  }
});

const best = async (found: typeof uploads) => {
  uploads = found;
  const version = await loadBestVersion(SONG, signal());
  return version?.name ?? null;
};

test("takes the best one that really plays", async () => {
  expect(
    await best({
      bandcamp: [{ stream: "file#295" }],
      soundcloud: [{ seconds: 295 }, { seconds: 295, stream: "gone.m3u8" }],
      youtube: [{ seconds: 295, stream: "file#broken" }],
    })
  ).toBe("bandcamp-0");
  expect(
    await best({
      soundcloud: [{ seconds: 295, stream: "whole.m3u8" }],
      youtube: [{ seconds: 295, stream: "file#295" }],
    })
  ).toBe("soundcloud-0");
});

test("asks for the title in its own script, where Shazam has translated it", async () => {
  typed = "Aphex Twin クスタル";
  uploads = { soundcloud: [{ seconds: 295, stream: "whole.m3u8" }] };
  const song = { ...SONG, originalTitle: "クスタル" };
  const version = await loadBestVersion(song, signal());
  expect(version?.name).toBe("soundcloud-0");
  expect(await findVersions(song, signal())).toHaveLength(1);
});

test("songs on YouTube that don't play leave its videos their tries", async () => {
  const gone = { seconds: 295 };
  expect(
    await best({
      videos: [{ seconds: 295, stream: "file#295" }],
      youtube: [gone, gone, gone],
    })
  ).toBe("videos-0");
});

test("Bandcamp's stream isn't opened just to hear how long it is", async () => {
  uploads = {
    bandcamp: [{ stream: "file#broken" }],
    soundcloud: [{ seconds: 295 }],
  };
  lengths = { "bandcamp-0": 294 };
  const version = await loadBestVersion(SONG, signal());
  expect(version?.name).toBe("bandcamp-0");
  // What its platform says still has to be the length of another one.
  lengths = { "bandcamp-0": 212 };
  expect(await loadBestVersion(SONG, signal())).toBeNull();
});

test("a preview or a recording of another length isn't the song", async () => {
  expect(
    await best({
      bandcamp: [{ stream: "file#212" }],
      soundcloud: [{ seconds: 295, stream: "preview.m3u8" }],
    })
  ).toBeNull();
  expect(
    await best({
      soundcloud: [{ seconds: 295, stream: "file#400" }],
      youtube: [{ seconds: 400, stream: "file#broken" }],
    })
  ).toBeNull();
  // Where nobody says a length, the artist's own page is believed.
  expect(await best({ bandcamp: [{ stream: "file#212" }] })).toBe("bandcamp-0");
});

test("lists what plays here, also what isn't certain, but loads only what is", async () => {
  uploads = {
    soundcloud: [
      { seconds: 212, stream: "whole.m3u8", uploader: "somebody" },
      { seconds: 295, stream: "whole.m3u8", streamable: false },
    ],
  };
  const versions = await findVersions(SONG, signal());
  expect(
    versions.map((version) => [version.certain, platformOf(version)])
  ).toEqual([[false, "soundcloud"]]);
  expect(await loadBestVersion(SONG, signal())).toBeNull();
});

test("a browser that opens nothing before Play gets the best one all the same", async () => {
  jest.useFakeTimers();
  const only = best({
    bandcamp: [{ stream: "file#never" }],
    youtube: [{ seconds: 295 }],
  });
  await giveUp();
  expect(await only).toBe("bandcamp-0");
  const other = best({
    bandcamp: [{ stream: "file#never" }],
    youtube: [{ seconds: 295, stream: "file#295" }],
  });
  await giveUp();
  expect(await other).toBe("youtube-0");
});

test("one platform that fails is no trouble, all of them are", async () => {
  const down = new Error("down");
  expect(
    await best({
      bandcamp: [{ stream: "file#295" }],
      soundcloud: down,
      youtube: down,
    })
  ).toBe("bandcamp-0");
  uploads = { bandcamp: down, soundcloud: down, youtube: down };
  await expect(loadBestVersion(SONG, signal())).rejects.toThrow("down");
  await expect(findVersions(SONG, signal())).rejects.toThrow("down");
});

test("stops when nobody waits any more", async () => {
  uploads = { bandcamp: [{ stream: "file#295" }] };
  const attempt = new AbortController();
  const loading = loadBestVersion(SONG, attempt.signal);
  attempt.abort();
  await expect(loading).rejects.toThrow();
});

test.each(["file#never", "never.m3u8"])(
  "%s isn't kept opening for nobody",
  async (stream) => {
    jest.useFakeTimers();
    // Nobody wants it any more.
    uploads = { soundcloud: [{ seconds: 295, stream }] };
    const attempt = new AbortController();
    const loading = loadBestVersion(SONG, attempt.signal);
    await untilOpening(1);
    attempt.abort();
    await expect(loading).rejects.toThrow();
    await untilOpening(0);
    // Another one is there already.
    expect(
      await best({
        soundcloud: [{ seconds: 295, stream: "file#295" }],
        youtube: [{ seconds: 295, stream }],
      })
    ).toBe("soundcloud-0");
    await untilOpening(0);
    // It took too long.
    const slow = `slow|${
      stream.startsWith("file") ? stream : `${server.url.origin}/${stream}`
    }`;
    const opened = openVersion(slow, signal());
    await giveUp();
    expect(await opened).toMatchObject({ seconds: 0 });
    await untilOpening(0);
  }
);
