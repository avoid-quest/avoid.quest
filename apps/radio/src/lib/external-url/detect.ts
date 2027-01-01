import type { Platform } from "@/lib/platform-types";
import { detectPlayablePlatformFromUrl } from "@/lib/platform-url-policy";

export function detectPlatformFromUrl(url: string): Platform | null {
  return detectPlayablePlatformFromUrl(url);
}
