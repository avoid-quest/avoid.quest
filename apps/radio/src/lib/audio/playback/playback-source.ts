export type PlaybackInput = {
  allowNativeHls?: boolean;
  format: "hls" | "progressive";
  live?: boolean;
  mimeType?: string;
  src: string;
};
