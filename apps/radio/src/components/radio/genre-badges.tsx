import { cn } from "@avoid.quest/ui";

const PLACEHOLDER_GENRE_VALUES = new Set([
  "",
  "-",
  "various",
  "misc",
  "other",
  "unknown",
  "n/a",
  "none",
  "null",
  "undefined",
  "radio",
  "libretime!",
]);

const GENERATED_SLUG_PATTERN = /^(?=[a-z\d]*[a-z])(?=[a-z\d]*\d)[a-z\d]{10,}$/u;
const MOUNT_PATH_PATTERN = /^\/[\w.-]*$/u;

function isPlaceholderMetadataValue(value: string): boolean {
  const text = value.trim();
  return (
    PLACEHOLDER_GENRE_VALUES.has(text.toLowerCase()) ||
    GENERATED_SLUG_PATTERN.test(text) ||
    MOUNT_PATH_PATTERN.test(text)
  );
}

const GENRE_SEPARATOR_PATTERN = /[,;|]/u;
// "Rock/Pop" is two genres; a spaced "R&B / Soul" stays one label.
const GENRE_SLASH_PATTERN = /(?<=\S)\/(?=\S)/u;

/** Distinct genres, keeping the first spelling and dropping placeholders. */
export function splitGenres(genre?: string | null): string[] {
  const genres = new Map<string, string>();
  const parts = (genre?.split(GENRE_SEPARATOR_PATTERN) ?? [])
    // Drop "n/a" before "/" splits it into "n" and "a".
    .filter((part) => !isPlaceholderMetadataValue(part))
    .flatMap((part) => part.split(GENRE_SLASH_PATTERN));
  for (const part of parts) {
    const value = part.trim();
    const key = value.toLowerCase();
    if (!(isPlaceholderMetadataValue(value) || genres.has(key))) {
      genres.set(key, value);
    }
  }
  return [...genres.values()];
}

/** Genres as small outline pills, in Details. */
export function GenreBadges({
  genre,
  className,
}: {
  genre?: string | null;
  className?: string;
}) {
  const genres = splitGenres(genre);
  if (genres.length === 0) {
    return null;
  }

  return (
    <ul className={cn("flex min-w-0 flex-wrap items-center gap-1", className)}>
      {genres.map((value) => (
        <li className="flex max-w-full min-w-0" key={value}>
          <span className="border-foreground/15 text-muted-foreground text-2xs flex h-4 min-w-0 items-center rounded-full border px-1.5 leading-none">
            <span className="truncate">{value}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
