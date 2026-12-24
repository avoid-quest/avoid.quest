import { beforeEach, describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { LiveStatus } from "@/lib/metadata/types";

import { DeckProvider } from "./deck-context";
import type { DeckContextValue } from "./deck-context";
import { DeckTransport } from "./deck-transport";

const LONG_TITLE =
  "ARSIDER VIDEOCHAT #2 original super long station title with no predictable length";
const STREAM_URL = "https://example.com/stream";

const deckContextMock: DeckContextValue = {
  addEffect: () => undefined,
  autoplay: false,
  channelFilter: 0,
  currentTrackIndex: 0,
  deckId: "deck-a",
  deckSide: "left",
  effects: [],
  effectsDryWet: 0,
  effectsTempo: 120,
  hasTracklist: false,
  isBuffering: false,
  isFileSource: false,
  isLoading: false,
  isPlaying: false,
  loadTrack: async (_streamUrl: string) => undefined,
  metadata: undefined,
  pan: 0,
  pause: () => undefined,
  play: async () => undefined,
  radio: {
    name: LONG_TITLE,
    streamUrl: STREAM_URL,
  },
  removeEffect: () => undefined,
  reorderEffects: () => undefined,
  repeat: false,
  reset: async () => undefined,
  resetEffect: () => undefined,
  seek: () => undefined,
  setAutoplay: () => undefined,
  setChannelFilter: () => undefined,
  setEffectsDryWet: () => undefined,
  setEffectsTempo: () => undefined,
  setPan: () => undefined,
  setRepeat: () => undefined,
  setSpeed: () => undefined,
  setVolume: () => undefined,
  soundId: null,
  speed: 1,
  tracks: undefined,
  updateEffect: () => undefined,
  visible: true,
  volume: 1,
};

// A module mock would replace useDeckContext for other tests in this process.
function renderTransport(nowPlaying?: LiveStatus): string {
  return renderToStaticMarkup(
    <DeckProvider value={deckContextMock}>
      <DeckTransport nowPlaying={nowPlaying} />
    </DeckProvider>
  );
}

describe("DeckTransport", () => {
  beforeEach(() => {
    deckContextMock.metadata = undefined;
    deckContextMock.deckSide = "left";
    deckContextMock.isPlaying = false;
    deckContextMock.isLoading = false;
    deckContextMock.isArriving = false;
    deckContextMock.error = null;
    deckContextMock.hasTracklist = false;
    deckContextMock.tracks = undefined;
  });

  test("keeps long station titles constrained and offers full details", () => {
    const html = renderTransport();

    expect(html.includes("block truncate")).toBeTrue();
    expect(html.includes(`title="${LONG_TITLE}"`)).toBeTrue();
    expect(html.includes(`Details for ${LONG_TITLE}`)).toBeTrue();
  });

  test("preserves the existing file transport and progress layout", () => {
    deckContextMock.metadata = {
      displayName: LONG_TITLE,
      duration: 100,
      fileName: "track.mp3",
      fileSize: 1000,
      isLocal: true,
      itemType: "track",
      mimeType: "audio/mpeg",
      platform: "static-audio",
      streamUrl: "blob:track",
      url: "",
    };
    const html = renderTransport();

    // It shrinks for a long title, and cuts off nothing of the seek bar.
    expect(html).toContain(
      '"flex min-w-0 flex-1 flex-col justify-center gap-0.5"'
    );
    expect(html.includes("block w-full truncate")).toBeTrue();
    expect(html.includes(`title="${LONG_TITLE}"`)).toBeTrue();
    expect(html.includes("Details for")).toBeFalse();
  });

  test("a station's time has its place before it runs, so that Play doesn't move", () => {
    expect(renderTransport()).toMatch(/class="[^"]*\binvisible\b[^"]*">0:00</);
  });

  test("a track has its bar, its length and its artist before Play", () => {
    deckContextMock.metadata = {
      artist: "Aphex Twin - Topic",
      duration: 294,
      itemType: "video",
      name: "Xtal",
      platform: "youtube",
      url: "",
      videoId: "x",
    };
    const waiting = renderTransport();
    expect(waiting).toContain('aria-label="Seek position"');
    expect(waiting).toContain(">4:54<");
    expect(waiting).toContain('title="Xtal · Aphex Twin"');
    expect(waiting).toContain('aria-label="Repeat"');
    // Of an album, it is the length of the track that is on.
    deckContextMock.hasTracklist = true;
    deckContextMock.tracks = [
      { duration: 61, name: "Xtal", streamUrl: STREAM_URL },
    ];
    expect(renderTransport()).toContain(">1:01<");
  });

  test("says why it doesn't play where its bar is, and only there", () => {
    deckContextMock.error = "Couldn't play it. Press Play again.";
    deckContextMock.metadata = {
      duration: 294,
      itemType: "track",
      name: "Xtal",
      platform: "bandcamp",
      url: "",
    };
    const html = renderTransport();
    expect(html).toMatch(/role="status"[^>]*>Couldn(&#x27;|')t play it\./);
    expect(html).toContain("invisible");
    deckContextMock.isLoading = true;
    expect(renderTransport()).not.toContain("play it.");
  });

  test("a track on its way takes the same places, and can be stopped", () => {
    deckContextMock.isArriving = true;
    deckContextMock.metadata = {
      artist: "Aphex Twin",
      itemType: "track",
      name: "Xtal",
      platform: "bandcamp",
      url: "",
    };
    const html = renderTransport();
    expect(html).toContain('title="Xtal · Aphex Twin"');
    expect(html).toContain('aria-label="Seek position"');
    expect(html).toContain(">–:––<");
    expect(html).toMatch(/<button[^>]*aria-label="Repeat"[^>]*disabled/);
  });

  test("marks active radio transports with a border, not a playback badge", () => {
    deckContextMock.isPlaying = true;
    const playing = renderTransport();
    expect(playing.includes("border-foreground/40")).toBeTrue();
    expect(playing.includes(">Now playing<")).toBeFalse();
    expect(playing.includes(">Ready<")).toBeFalse();

    deckContextMock.isLoading = true;
    const connecting = renderTransport();
    expect(connecting.includes("border-foreground/40")).toBeFalse();
    // Said once it takes a while, and stopped with the same button.
    expect(connecting.includes('aria-label="Pause deck A"')).toBeTrue();

    deckContextMock.isPlaying = false;
    deckContextMock.isLoading = false;
    const paused = renderTransport();
    expect(paused.includes("border-foreground/40")).toBeFalse();
    expect(paused.includes("Connecting…")).toBeFalse();
  });

  test("keeps both playing decks out of live announcements", () => {
    deckContextMock.isPlaying = true;
    const decks = (["left", "right"] as const).map((side) => {
      deckContextMock.deckSide = side;
      return renderTransport();
    });
    expect(decks.join("").includes("aria-live")).toBeFalse();
  });

  for (const side of ["left", "right"] as const) {
    test(`shows current radio metadata inside the ${side} transport`, () => {
      deckContextMock.deckSide = side;
      const nowPlaying: LiveStatus = {
        artist: "Current Host",
        channelName: LONG_TITLE,
        channelUrl: STREAM_URL,
        description: "Current description",
        expiresAt: 2000,
        genre: "Ambient",
        images: [{ url: "https://example.com/show.jpg" }],
        isLive: true,
        itemUrl: "https://example.com/show",
        metadataSource: "icy",
        sampledAt: 1000,
        title: "Current Show",
      };
      const html = renderTransport(nowPlaying);
      expect(html.includes("Current Host")).toBeTrue();
      expect(html.includes("Details for Current Show")).toBeTrue();
      expect(html.includes('src="https://example.com/show.jpg"')).toBeTrue();
      expect(html.includes('href="https://example.com/show"')).toBeTrue();
      expect(html.includes('aria-label="Play deck A"')).toBeTrue();
    });
  }
});
