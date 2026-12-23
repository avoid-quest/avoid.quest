import { validatePublicHttpUrl } from "@avoid.quest/sources";
import type {
  PublicHttpUrlResult,
  ResolvedPublicHttpUrlFailure,
} from "@avoid.quest/sources";

export type { PublicHostnameResolver as StreamHostnameResolver } from "@avoid.quest/sources";
export { validateResolvedPublicHttpUrl as validateResolvedPublicStreamUrl } from "@avoid.quest/sources";

export type StreamUrlValidationFailure =
  | "required"
  | ResolvedPublicHttpUrlFailure;

export type StreamUrlValidationResult =
  | PublicHttpUrlResult
  | { readonly ok: false; readonly reason: "required" };

export function validatePublicStreamUrl(
  url: string | null
): StreamUrlValidationResult {
  return url ? validatePublicHttpUrl(url) : { ok: false, reason: "required" };
}
