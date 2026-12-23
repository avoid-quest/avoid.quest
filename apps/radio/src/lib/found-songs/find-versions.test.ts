import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import type { Radio } from "@/lib/audio";
import * as search from "@/lib/hooks/use-external-search";
import * as loaders from "@/lib/node-source-loaders";
import type { UnifiedSearchResult } from "@/lib/platform-types";

import { findVersions, loadBestVersion } from "./find-versions";

const SONG = { artist: "Aphex Twin", title: "Xtal" };

/** A playlist of three parts, or of a preview. */
const server = Bun.serve({
  fetch: ({ url }) => {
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
  removeAttribute() {}
}

type Platform = "bandcamp" | "soundcloud" | "youtube";
type Uploads = Upload[] | Error | Promise<Upload[]>;
type Upload = { seconds?: number; stream?: string; uploader?: string };
const loaded: string[] = [];
let uploads: Partial<Record<Platform, Uploads>> = {};
const originalAudio = Object.getOwnPropertyDescriptor(globalThis, "Audio");
const { setTimeout: realTimeout } = globalThis;
const restore: (() => void)[] = [];
const signal = () => new AbortController().signal;

beforeEach(() => {
  Object.defineProperty(globalThis, "Audio", {
    configurable: true,
    value: FakeAudio,
  });
  // Nobody waits seconds for a server that never answers.
  globalThis.setTimeout = ((run: () => void, ms = 0) =>
    realTimeout(run, ms > 1000 ? 60 : ms)) as typeof setTimeout;
  const searching = spyOn(
    search.externalPlatformSearchWorkflow,
    "search"
  ).mockImplementation(async ({ platform, query }) => {
    expect(query).toBe("Aphex Twin Xtal");
    const found = (await uploads[platform as Platform]) ?? [];
    if (found instanceof Error) {
      throw found;
    }
    return found.map(
      ({ seconds, stream, uploader = "Aphex Twin" }, index) =>
        ({
          artist: uploader,
          duration: seconds,
          id: `${platform}-${index}`,
          platform,
          title: uploader === "Aphex Twin" ? "Xtal" : "Aphex Twin - Xtal",
          type: "track",
          url: `${platform}-${index}|${stream ?? ""}`,
        }) as UnifiedSearchResult
    );
  });
  loaded.length = 0;
  const loading = spyOn(loaders, "loadSourceUrl").mockImplementation(
    async (url) => {
      loaded.push(url.split("|")[0] ?? "");
      const [name = "", streamUrl = ""] = url.split("|");
      if (!streamUrl) {
        return { error: "SoundCloud track has no playable transcodings" };
      }
      const isHls = streamUrl.endsWith(".m3u8");
      return {
        radio: {
          name,
          streamFormat: isHls ? "hls" : "progressive",
          streamUrl: isHls ? `${server.url.origin}/${streamUrl}` : streamUrl,
        } as Radio,
      };
    }
  );
  restore.push(
    () => searching.mockRestore(),
    () => loading.mockRestore()
  );
});
afterEach(() => {
  globalThis.setTimeout = realTimeout;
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
  return (await loadBestVersion(SONG, signal()))?.name ?? null;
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

test("tries two of a platform, each once", async () => {
  const refuses = { seconds: 295 };
  expect(
    await best({
      soundcloud: [refuses, refuses, refuses],
      youtube: [{ seconds: 295, stream: "gone.m3u8" }],
    })
  ).toBeNull();
  expect(loaded).toEqual(["soundcloud-0", "soundcloud-1", "youtube-0"]);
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

test("what isn't certain is found, but not loaded", async () => {
  uploads = {
    soundcloud: [{ seconds: 295, stream: "whole.m3u8", uploader: "somebody" }],
  };
  const versions = await findVersions(SONG, signal());
  expect(versions.map(({ isCertain }) => isCertain)).toEqual([false]);
  expect(await loadBestVersion(SONG, signal())).toBeNull();
});

test("a browser that opens nothing before Play gets the best one all the same", async () => {
  expect(
    await best({
      bandcamp: [{ stream: "file#never" }],
      youtube: [{ seconds: 295 }],
    })
  ).toBe("bandcamp-0");
  expect(
    await best({
      bandcamp: [{ stream: "file#never" }],
      youtube: [{ seconds: 295, stream: "file#295" }],
    })
  ).toBe("youtube-0");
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
  expect(loadBestVersion(SONG, signal())).rejects.toThrow(
    "No platform answered"
  );
});

test("a slow platform is waited for only when the others don't help", async () => {
  const never = new Promise<Upload[]>(() => {});
  expect(
    await best({
      bandcamp: [{ stream: "file#295" }],
      soundcloud: [{ seconds: 295 }],
      youtube: never,
    })
  ).toBe("bandcamp-0");
  const late = Bun.sleep(90).then(() => [{ seconds: 295, stream: "file#295" }]);
  expect(await best({ soundcloud: [{ seconds: 295 }], youtube: late })).toBe(
    "youtube-0"
  );
  // Nobody has said yet how long it is, so somebody may still disagree.
  const other = Bun.sleep(90).then(() => [{ seconds: 295 }]);
  expect(
    await best({ bandcamp: [{ stream: "file#212" }], youtube: other })
  ).toBeNull();
});

test("stops when nobody waits any more", async () => {
  uploads = { bandcamp: [{ stream: "file#295" }] };
  const attempt = new AbortController();
  const loading = loadBestVersion(SONG, attempt.signal);
  attempt.abort();
  expect(loading).rejects.toThrow();
});
