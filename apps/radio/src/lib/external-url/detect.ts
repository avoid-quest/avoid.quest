import { detectBrowserAudioSource } from "@/lib/browser-audio-links";
import type { Platform } from "@/lib/platform-types";
import { detectPlayablePlatformFromUrl } from "@/lib/platform-url-policy";

/**
 * Detects the platform from a URL string.
 */
export function detectPlatformFromUrl(url: string): Platform | null {
  return detectBrowserAudioSource(url) ?? detectPlayablePlatformFromUrl(url);
}
