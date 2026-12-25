import type { Radio } from "@/lib/audio";

export function isSameRadio(
  a: Radio | null | undefined,
  b: Radio | null | undefined
): boolean {
  if (!(a && b)) {
    return false;
  }
  if (a.id !== undefined && b.id !== undefined) {
    return String(a.id) === String(b.id);
  }
  return a.streamUrl === b.streamUrl;
}
