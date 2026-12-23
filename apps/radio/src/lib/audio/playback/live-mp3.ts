/**
 * Edge 159 and Chromium 161 read a minute of an MP3 before they play any of it,
 * so a live station stays silent for that minute: https://crbug.com/599271632.
 * There, and only there, the stream goes through a MediaSource, which starts at
 * once. When the browsers are fixed, `checkMp3Start` finds nothing any more.
 */
const MP3_TYPES = new Set(["audio/mpeg", "audio/mp3", "audio/x-mpeg"]);
const MAX_SECONDS_AHEAD = 60;
const CHECK_TIMEOUT_MS = 1000;

let check: Promise<boolean> | null = null;

/** 40 silent MP3 frames of `size` bytes each: 1.04 seconds. */
function silentFrames(
  bitRateByte: number,
  size: number
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(40 * size);
  for (let offset = 0; offset < bytes.length; offset += size) {
    bytes.set([0xff, 0xfb, bitRateByte, 0x64], offset);
  }
  return bytes;
}

/**
 * Loads a silent file whose first half has a tenth of the bit rate of the rest.
 * A browser that stops reading early takes it for 3.9 seconds long. Only one
 * with the fault has read it all, and knows that it is 2.1.
 */
function loadSilentFile(): Promise<boolean> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(
      new Blob([silentFrames(0x10, 104), silentFrames(0xe0, 1044)], {
        type: "audio/mpeg",
      })
    );
    const audio = new Audio();
    const finish = (): void => {
      clearTimeout(timeoutId);
      URL.revokeObjectURL(url);
      resolve(audio.duration < 3);
    };
    const timeoutId = setTimeout(finish, CHECK_TIMEOUT_MS);
    audio.preload = "metadata";
    audio.addEventListener("loadedmetadata", finish, { once: true });
    audio.addEventListener("error", finish, { once: true });
    audio.src = url;
  });
}

/**
 * Whether this browser starts a live MP3 a minute late; it takes some
 * milliseconds, once. Null where it can't be, outside Chromium, so that a
 * station's address still goes in at once, inside the tap.
 */
export function checkMp3Start(): Promise<boolean> | null {
  if (!("userAgentData" in navigator)) {
    return null;
  }
  check ??= loadSilentFile();
  return check;
}

function nextEvent(target: EventTarget, type: string): Promise<Event> {
  return new Promise((resolve) => {
    target.addEventListener(type, resolve, { once: true });
  });
}

function secondsAhead(audio: HTMLAudioElement): number {
  const { buffered, currentTime } = audio;
  return buffered.length > 0
    ? buffered.end(buffered.length - 1) - currentTime
    : 0;
}

/**
 * Plays the live MP3 at `url` on `audio` until `request` aborts. Aborts it and
 * calls `onUnreadable` if it isn't an MP3 or its server doesn't let the page
 * read it.
 */
export async function playLiveMp3(
  audio: HTMLAudioElement,
  url: string,
  request: AbortController,
  onUnreadable: () => void
): Promise<void> {
  const { signal } = request;
  const mediaSource = new MediaSource();
  const objectUrl = URL.createObjectURL(mediaSource);
  signal.addEventListener("abort", () => URL.revokeObjectURL(objectUrl), {
    once: true,
  });
  const opened = nextEvent(mediaSource, "sourceopen");
  audio.src = objectUrl;
  audio.load();

  let hasAudio = false;
  try {
    await opened;
    const response = await fetch(url, { cache: "no-store", signal });
    const type = response.headers.get("content-type")?.split(";")[0]?.trim();
    if (!(response.ok && response.body && MP3_TYPES.has(type ?? ""))) {
      throw new Error("Not a readable MP3 stream");
    }
    const sourceBuffer = mediaSource.addSourceBuffer("audio/mpeg");
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      const updated = nextEvent(sourceBuffer, "updateend");
      sourceBuffer.appendBuffer(value);
      await updated;
      if (mediaSource.readyState !== "open") {
        throw new Error("The browser found no MP3 in the stream");
      }
      hasAudio ||= sourceBuffer.buffered.length > 0;
      // While it is paused, the rest waits at the server.
      while (secondsAhead(audio) > MAX_SECONDS_AHEAD && !signal.aborted) {
        await nextEvent(audio, "timeupdate");
      }
    }
    if (!hasAudio) {
      throw new Error("The stream was empty");
    }
    mediaSource.endOfStream();
  } catch {
    if (signal.aborted) {
      return;
    }
    if (!hasAudio) {
      request.abort();
      onUnreadable();
    } else if (mediaSource.readyState === "open") {
      mediaSource.endOfStream("network");
    }
  }
}
