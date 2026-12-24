import type {
  MediaEngineLoadOptions,
  MediaEngineSnapshot,
} from "@avoid.quest/media/playback";

type PlaybackInput = {
  allowNativeHls?: boolean;
  format: "hls" | "progressive";
  /** Undefined for a pasted link: only its server knows whether it is a station. */
  live?: boolean;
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
  /** It went to another speed by itself: a live station can't play faster for long. */
  onSpeed?: (speed: number) => void;
};

export type { PlaybackInput, PlaybackSource, PlaybackSourceCallbacks };
