import type { UnifiedSearchResult } from "@/lib/platform-types";

/** What a found song is known by. Nobody says how long it is. */
export type KnownSong = {
  readonly artist?: string | undefined;
  readonly title: string;
};

/** Shorter is a preview, longer is a mix or a loop. */
const MIN_SECONDS = 60;
const MAX_SECONDS = 15 * 60;
/** Radio's server takes no longer search. */
const MAX_QUERY_LENGTH = 200;

/**
 * Words that make another recording of a song. A result that has one the song hasn't is another
 * song, however well the rest fits.
 */
const OTHER_VERSION =
  /\b(?:8d|acapella|acoustic|bootleg|breakdown|chopped|cover(?:ed|s)?|cut|demo|dub|edit|flip|guitar|hours?|instrumental|karaoke|live|loop(?:ed)?|mash ?up|medley|mix|nightcore|orchestra|piano|preview|re ?(?:boot|edit|fix|make|mix(?:ed)?|touch|work)|reverb|reversed|rmx|sample|screwed|session|slowed|snippet|sped|speed|teaser|tribute|tutorial|version|vip)\b/;

/** The same recording under a longer name: "Original Mix", "2009 Remaster", "Official Video". */
const SAME_RECORDING =
  /\b(?:(?:19|20)\d\d )?(?:digital )?remaster(?:ed)?\b(?: (?:version|(?:19|20)\d\d))*|\b(?:(?:official|original|album|single|radio|extended|full|full length|long|short|main|mono|stereo|explicit|12|12 inch|7|7 inch) )+(?:mix|version|edit)\b|^(?:edit|extended)$|\b(?:official |original |music |lyrics? )*(?:audio|video|visuali[sz]er|lyrics?)\b|\b(?:clip|original|hd|hq|4k|high quality|mono|stereo|explicit|vinyl rip|vinyl|mp3|wav|m4a|(?:19|20)\d\d)\b/g;

/** Words between names. */
const JOINING = /\b(?:and|by|with|vs|feat|ft|featuring|x)\b/g;

const FEATURING =
  /[([]?\b(?:feat|ft|featuring)\b\.?\s+([^()[\]|]*?)(?:[)\]]|(?=\s[-–—|]\s)|(?=[([])|$)/gi;
const GROUP = /[([]([^()[\]]*)[)\]]/g;

function normalize(text: string): string {
  return text
    .replaceAll("&amp;", "&")
    .normalize("NFKD")
    .replaceAll(/\p{M}|['’‘`´]/gu, "")
    .toLowerCase()
    .replaceAll("&", " and ")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const squeeze = (text: string) => text.replaceAll(/\s+/g, " ").trim();

const clean = (text: string) =>
  squeeze(normalize(text).replaceAll(SAME_RECORDING, " "));

/** Every name in "A & B feat. C", and the whole, all without a leading "the". */
function namesIn(artist: string): string[] {
  return [
    artist,
    ...artist.split(
      /\s*(?:[,&/+;|]|\s(?:x|vs\.?|and|with|feat\.?|ft\.?|featuring)\s)\s*/i
    ),
  ]
    .map((name) => normalize(name).replace(/^the /, ""))
    .filter(Boolean);
}

type Title = {
  /** The title, without what stands in brackets. */
  readonly base: string;
  readonly guests: string[];
  /** The brackets that say more than that it is the same recording. */
  readonly extras: string[];
  readonly text: string;
};

/** "I Feel Love - Single Version" is "I Feel Love (Single Version)". */
const inBrackets = (title: string) =>
  title.replace(/\s[-–—]\s([^-–—]*)$/, (whole, last: string) =>
    OTHER_VERSION.test(normalize(last)) || clean(last) === ""
      ? ` (${last})`
      : whole
  );

function readTitle(title: string): Title {
  const guests: string[] = [];
  const extras: string[] = [];
  const base = inBrackets(title)
    .replaceAll(FEATURING, (_, names: string) => {
      guests.push(...namesIn(names));
      return " ";
    })
    .replaceAll(GROUP, (_, group: string) => {
      const extra = clean(group);
      if (extra) {
        extras.push(extra);
      }
      return " ";
    });
  return { base, extras, guests, text: normalize(title) };
}

/** "C. Craig's Mind Mix" is "Carl Craig's Mind Mix". */
function sameVersion(left: string, right: string): boolean {
  const others = right.split(" ");
  const words = left.split(" ");
  return (
    words.length === others.length &&
    words.every((word, index) => {
      const other = others[index] ?? "";
      return (
        word === other ||
        (word.length === 1 && other.startsWith(word)) ||
        (other.length === 1 && word.startsWith(other))
      );
    })
  );
}

/** Who put it there: "Aphex Twin - Topic", "aphextwin", "UB40 Official", "MassiveAttackVEVO". */
const uploaderName = (name: string) =>
  normalize(name)
    .replaceAll(/\b(?:topic|official|music|band)\b/g, " ")
    .trim()
    .replace(/^the /, "")
    .replaceAll(" ", "")
    .replace(/vevo$/, "");

/** Takes `phrase` out of `text` once, as whole words, or says that it isn't there. */
function without(text: string, phrase: string): string | null {
  const at = ` ${text} `.indexOf(` ${phrase} `);
  return at === -1
    ? null
    : squeeze(`${text.slice(0, at)} ${text.slice(at + phrase.length)}`);
}

/** What to type for it: artist and title, and the version only where it is another recording. */
export function songQuery({ artist = "", title }: KnownSong): string {
  const plain = inBrackets(title)
    .replaceAll(FEATURING, " ")
    .replaceAll(GROUP, (group, text: string) => (clean(text) ? group : " "));
  return squeeze(`${artist} ${plain}`).slice(0, MAX_QUERY_LENGTH);
}

/** What stands in `title` besides the song and its artists, or `null` without the song. */
function strayWords(
  title: string,
  song: string,
  names: readonly string[]
): { named: string[]; words: string } | null {
  let words = without(title, song);
  if (words === null) {
    return null;
  }
  // "04 Afro Blue", but not "Blue Monday 88".
  const [number] = /^\d{1,2} /.exec(title) ?? [];
  if (number && `${words} `.startsWith(number)) {
    words = words.slice(number.length);
  }
  words = squeeze(
    words.replaceAll(SAME_RECORDING, " ").replaceAll(JOINING, " ")
  );
  const named: string[] = [];
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const fewer = without(words, squeeze(name.replaceAll(JOINING, " ")));
    if (fewer !== null) {
      named.push(name);
      words = fewer;
    }
  }
  return { named, words: words.replace(/^the$/, "") };
}

/** Another length of the same recording, such as "Extended Mix" or "Radio Edit". */
const lengthOf = (title: string) =>
  /\b(?:extended|long|short|radio|edit|12|7)\b/.exec(title)?.[0];

/**
 * How well `result` fits, from 1, or 0 when it isn't certainly the song: its title is the song's
 * and says nothing more, its artist is the song's, and it is the same version.
 */
function fit(song: KnownSong, result: UnifiedSearchResult): Fit | null {
  const wanted = readTitle(song.title);
  const title = clean(wanted.base) || normalize(wanted.base);
  const artists = namesIn(song.artist ?? "");
  const { duration = 0, platform } = result;
  if (
    !(title && artists.length > 0) ||
    (duration > 0 && (duration < MIN_SECONDS || duration > MAX_SECONDS)) ||
    OTHER_VERSION.test(normalize(result.artist))
  ) {
    return null;
  }

  const found = readTitle(result.title);
  const isSameVersion =
    found.extras.every(
      (extra) =>
        wanted.guests.includes(extra) ||
        wanted.extras.some((other) => sameVersion(extra, other))
    ) &&
    wanted.extras.every(
      (extra) =>
        !OTHER_VERSION.test(extra) ||
        found.extras.some((other) => sameVersion(extra, other))
    );
  const stray = strayWords(squeeze(normalize(found.base)), title, [
    ...artists,
    ...wanted.guests,
  ]);
  if (!(isSameVersion && stray?.words === "")) {
    return null;
  }

  // On Bandcamp, somebody else's upload is somebody else's recording.
  const isBandcamp = platform === "bandcamp";
  const uploaders = isBandcamp ? [result.artist] : namesIn(result.artist);
  const isTheirs = uploaders.some((uploader) =>
    artists.some((name) => uploaderName(name) === uploaderName(uploader))
  );
  if (!(
    isTheirs ||
    (!isBandcamp && stray.named.some((name) => artists.includes(name)))
  )) {
    return null;
  }
  const length = lengthOf(found.text);
  return {
    isTheirs,
    score:
      (isTheirs ? 2 : 0) +
      (found.text.includes(wanted.text) ? 1 : 0) -
      (length && length !== lengthOf(wanted.text) ? 2 : 0) -
      (/\bvideo\b/.test(found.text) ? 1 : 0) -
      // It comes through servers of others, which are slow and often refuse.
      (platform === "youtube" ? 2 : 0),
  };
}

type Fit = { readonly isTheirs: boolean; readonly score: number };

export type SongVersion = UnifiedSearchResult & {
  /** The artist's own, or as long as somebody else's: no slowed, cut or mislabelled copy. */
  readonly isCertain: boolean;
};

/** Whether two uploads last as long. A copy that is slowed down, cut or something else doesn't. */
export const sameLength = (one = 0, other = 0) =>
  one > 0 && other > 0 && Math.abs(one - other) <= Math.max(one, other) / 50;

/** The results that are the song, the best first. Of equals, the earlier one goes first. */
export function songVersions(
  song: KnownSong,
  results: readonly UnifiedSearchResult[]
): SongVersion[] {
  const fitting = results.flatMap((result) => {
    const how = fit(song, result);
    return how ? [{ ...how, result }] : [];
  });
  return fitting
    .map(({ isTheirs, result, score }) => {
      const isConfirmed = fitting.some(
        (other) =>
          other.result.id !== result.id &&
          sameLength(other.result.duration, result.duration)
      );
      return {
        score: score + (isConfirmed ? 1 : 0),
        version: { ...result, isCertain: isTheirs || isConfirmed },
      };
    })
    .sort(
      (a, b) =>
        Number(b.version.isCertain) - Number(a.version.isCertain) ||
        b.score - a.score
    )
    .map(({ version }) => version);
}
