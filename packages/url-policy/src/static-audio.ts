import { validateResolvedPublicHttpUrl } from "./public-http-url.js";
import type {
  PublicHostnameResolver,
  PublicHttpUrlFailure,
  PublicHttpUrlResult,
} from "./public-http-url.js";

export const AUDIO_EXTENSIONS: readonly string[] = [
  ".mp3",
  ".wav",
  ".ogg",
  ".flac",
  ".m4a",
  ".aac",
  ".webm",
  ".opus",
];

export const PLAYLIST_EXTENSIONS: readonly string[] = [".m3u", ".m3u8", ".pls"];

function getExtension(url: string): string {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();
    const lastDot = pathname.lastIndexOf(".");
    if (lastDot === -1) {
      return "";
    }
    return pathname.slice(lastDot);
  } catch {
    return "";
  }
}

export function isAudioUrl(url: string): boolean {
  return AUDIO_EXTENSIONS.includes(getExtension(url));
}

export function isPlaylistUrl(url: string): boolean {
  return PLAYLIST_EXTENSIONS.includes(getExtension(url));
}

export function isStaticAudioUrl(url: string): boolean {
  return isAudioUrl(url) || isPlaylistUrl(url);
}

export function getFilenameFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const { pathname } = parsed;
    const lastSlash = pathname.lastIndexOf("/");
    const filename =
      lastSlash === -1 ? pathname : pathname.slice(lastSlash + 1);
    const lastDot = filename.lastIndexOf(".");
    const name = lastDot === -1 ? filename : filename.slice(0, lastDot);
    return decodeURIComponent(name).replaceAll(/[_-]+/g, " ").trim();
  } catch {
    return "Unknown";
  }
}

export type PublicStaticAudioUrlFailure =
  | PublicHttpUrlFailure
  | "unsupported-url";

export type PublicStaticAudioUrlResult =
  | PublicHttpUrlResult
  | { ok: false; reason: "unsupported-url" };

type ValidatePublicStaticAudioUrlOptions = {
  resolveHostname?: PublicHostnameResolver | false;
  signal?: AbortSignal;
};

export function validatePublicStaticAudioUrl(
  url: string,
  options: ValidatePublicStaticAudioUrlOptions = {}
): Promise<PublicStaticAudioUrlResult> {
  if (!isStaticAudioUrl(url)) {
    return Promise.resolve({ ok: false, reason: "unsupported-url" });
  }

  return validateResolvedPublicHttpUrl(url, options);
}
