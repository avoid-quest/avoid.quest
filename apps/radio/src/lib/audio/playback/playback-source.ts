export type PlaybackInput = {
  allowNativeHls?: boolean;
  format: "hls" | "progressive";
  /** Undefined for a pasted link: only its server knows whether it is a station. */
  live?: boolean;
  /** Of a file: Safari mixes no WebM. */
  mimeType?: string;
  src: string;
};
