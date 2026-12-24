import type {
  MediaEngineLoadOptions,
  MediaEngineSnapshot,
} from "@avoid.quest/media/playback";

type PlaybackInput = {
  allowNativeHls?: boolean;
  format: "hls" | "progressive";
  /** Live provenance takes precedence over the browser's reported duration. */
  live?: true;
  /** Of a file: Safari mixes no WebM. */
  mimeType?: string;
  /** Another address, for one that expires. */
  renew?: MediaEngineLoadOptions["renew"];
  src: string;
};

type PlaybackSource = {
  readonly currentTime: number;
  readonly duration: number;
  /** Whether what it loaded has played. */
  readonly hasPlayed: boolean;
  readonly id: string;
  readonly isActive: boolean;
  readonly output: AudioNode | null;
  readonly status: MediaEngineSnapshot["status"];
  volume: number;
  cleanup: () => void;
  /** Starts loading at once; `play` waits for it. */
  load: (input: PlaybackInput, startPositionSeconds?: number) => void;
  pause: () => void;
  play: () => Promise<void>;
  seek: (position: number) => void;
  setPlaybackRate: (rate: number) => void;
  /** Key lock: keep the pitch while the rate changes. */
  setPreservesPitch: (preservesPitch: boolean) => void;
  stop: () => void;
};

type PlaybackSourceCallbacks = {
  onPlaying?: () => void;
  onPaused?: () => void;
  onBuffering?: (isBuffering: boolean) => void;
  onError?: (error: Error) => void;
  onEnded?: () => void;
};

export type { PlaybackInput, PlaybackSource, PlaybackSourceCallbacks };
