import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { playLiveMp3 } from "./live-mp3.js";

const STATION = "https://radio.example/live";

function ranges(end: number): TimeRanges {
  return { end: () => end, length: end > 0 ? 1 : 0, start: () => 0 };
}

/** Not a real `EventTarget`, whose `Event` other tests replace. */
class FakeTarget {
  readonly #listeners = new Map<string, (event: Event) => void>();

  addEventListener(type: string, listener: (event: Event) => void): void {
    this.#listeners.set(type, listener);
  }

  emit(type: string): void {
    this.#listeners.get(type)?.(new Event(type));
  }
}

class FakeMediaSource extends FakeTarget {
  static last: FakeMediaSource;
  static findsMp3 = true;
  readyState: ReadyState = "open";
  readonly chunks: unknown[] = [];
  readonly ends: (string | undefined)[] = [];

  constructor() {
    super();
    FakeMediaSource.last = this;
    queueMicrotask(() => this.emit("sourceopen"));
  }

  addSourceBuffer(): FakeTarget {
    const buffer = Object.assign(new FakeTarget(), {
      appendBuffer: (chunk: unknown) => {
        this.chunks.push(chunk);
        buffer.buffered = ranges(FakeMediaSource.findsMp3 ? 1 : 0);
        if (!FakeMediaSource.findsMp3) {
          this.readyState = "ended";
        }
        queueMicrotask(() => buffer.emit("updateend"));
      },
      buffered: ranges(0),
    });
    return buffer;
  }

  endOfStream(why?: string): void {
    this.readyState = "ended";
    this.ends.push(why);
  }
}

class FakeAudio extends FakeTarget {
  buffered = ranges(0);
  currentTime = 0;
  src = "";
  load(): void {
    // The fake source opens by itself.
  }
}

const original = {
  createObjectURL: URL.createObjectURL,
  fetch: globalThis.fetch,
  mediaSource: globalThis.MediaSource,
};

beforeEach(() => {
  FakeMediaSource.findsMp3 = true;
  Object.assign(globalThis, { MediaSource: FakeMediaSource });
  URL.createObjectURL = () => "blob:station";
});

afterEach(() => {
  URL.createObjectURL = original.createObjectURL;
  Object.assign(globalThis, {
    MediaSource: original.mediaSource,
    fetch: original.fetch,
  });
});

/** Plays a station that sends `chunks` and then ends as `end` says. */
async function playStation({
  chunks = 1,
  end = "close",
  type = "audio/mpeg",
}: {
  chunks?: number;
  end?: "close" | "cut";
  type?: string;
} = {}) {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        if (sent < chunks) {
          sent += 1;
          controller.enqueue(new Uint8Array([sent]));
        } else if (end === "cut") {
          controller.error(new Error("cut"));
        } else {
          controller.close();
        }
      },
    },
    { highWaterMark: 0 }
  );
  Object.assign(globalThis, {
    fetch: () =>
      Promise.resolve(
        new Response(body, { headers: { "content-type": type } })
      ),
  });
  const audio = new FakeAudio();
  const onUnreadable = mock(() => undefined);
  const request = new AbortController();
  await playLiveMp3(
    audio as unknown as HTMLAudioElement,
    STATION,
    request,
    onUnreadable
  );
  return { audio, isOpen: !request.signal.aborted, onUnreadable };
}

test("feeds a live MP3 to the element", async () => {
  const { audio, isOpen, onUnreadable } = await playStation({ chunks: 3 });
  expect(audio.src).toBe("blob:station");
  expect(FakeMediaSource.last.chunks).toHaveLength(3);
  expect(FakeMediaSource.last.ends).toEqual([undefined]);
  expect(isOpen).toBe(true);
  expect(onUnreadable).not.toHaveBeenCalled();
});

test("tells the element when the connection broke off", async () => {
  const { onUnreadable } = await playStation({ end: "cut" });
  expect(FakeMediaSource.last.ends).toEqual(["network"]);
  expect(onUnreadable).not.toHaveBeenCalled();
});

test.each([
  ["another format", { type: "audio/aac" }],
  ["an empty stream", { chunks: 0 }],
  ["a server that can't be reached", { chunks: 0, end: "cut" as const }],
])("leaves %s to the element, and stops reading it", async (_name, station) => {
  const { isOpen, onUnreadable } = await playStation(station);
  expect(onUnreadable).toHaveBeenCalledTimes(1);
  expect(isOpen).toBe(false);
});

test("leaves a stream that only says it is MP3 to the element", async () => {
  FakeMediaSource.findsMp3 = false;
  const { onUnreadable } = await playStation();
  expect(onUnreadable).toHaveBeenCalledTimes(1);
});
