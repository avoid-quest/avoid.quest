import type { BroadcastProgramme, MediaImage } from "@avoid.quest/sources";

export type { BroadcastProgramme } from "@avoid.quest/sources";

export const PROGRAMME_HORIZON_MS = 24 * 60 * 60_000;
export const MAX_PROGRAMMES_PER_CHANNEL = 48;
const ISO_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const COLLAPSE_WHITESPACE_PATTERN = /\s+/g;

/** Reject local/ambiguous times and calendar rollover such as February 30. */
export function programmeTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || !ISO_TIMESTAMP.test(value)) {
    return null;
  }
  const time = Date.parse(value);
  const wall = Date.parse(`${value.slice(0, 19)}Z`);
  return Number.isFinite(time) &&
    Number.isFinite(wall) &&
    new Date(wall).toISOString().slice(0, 19) === value.slice(0, 19)
    ? time
    : null;
}

function cleanText(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const cleaned = value.replace(COLLAPSE_WHITESPACE_PATTERN, " ").trim();
  return cleaned ? cleaned.slice(0, limit) : undefined;
}

function sanitizeImages(
  images: readonly MediaImage[] | undefined
): MediaImage[] | undefined {
  if (!images || images.length === 0) {
    return undefined;
  }
  const valid: MediaImage[] = [];
  for (const image of images) {
    if (image.url.length > 2048) {
      continue;
    }
    try {
      const parsed = new URL(image.url);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        valid.push({ ...image, url: parsed.href });
      }
    } catch {
      // Drop malformed URLs
    }
  }
  return valid.length > 0 ? valid : undefined;
}

/** Shared validity, horizon and size limits for normalized broadcast programmes. */
export function normalizeProgrammes(
  candidates: readonly Partial<BroadcastProgramme>[],
  now: number
): BroadcastProgramme[] {
  const programmes = new Map<string, BroadcastProgramme>();
  for (const candidate of candidates.slice(0, 512)) {
    const { start, end } = candidate;
    const title = cleanText(candidate.title, 512);
    if (
      !(
        title &&
        typeof start === "number" &&
        typeof end === "number" &&
        Number.isFinite(start) &&
        Number.isFinite(end) &&
        end > start &&
        end - start <= PROGRAMME_HORIZON_MS &&
        end > now &&
        start >= now - PROGRAMME_HORIZON_MS &&
        start < now + PROGRAMME_HORIZON_MS
      )
    ) {
      continue;
    }
    const categories = (candidate.categories ?? [])
      .slice(0, 10)
      .map((category) => cleanText(category, 100))
      .filter((category): category is string => category !== undefined);
    const description = cleanText(candidate.description, 8000);
    const images = sanitizeImages(candidate.images);
    programmes.set(`${start}:${end}`, {
      ...(categories.length > 0 ? { categories } : {}),
      ...(candidate.channelId ? { channelId: candidate.channelId } : {}),
      ...(description ? { description } : {}),
      end,
      ...(images ? { images } : {}),
      start,
      title,
    });
  }
  return [...programmes.values()]
    .sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
    .slice(0, MAX_PROGRAMMES_PER_CHANNEL);
}
