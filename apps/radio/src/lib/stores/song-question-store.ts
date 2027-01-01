import { AppError } from "@avoid.quest/error";
import type { RecognizedSong } from "@avoid.quest/media/recognize";
import { Store, useSelector } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import { keepSong } from "@/lib/collections/found-songs";
import type { OnAir } from "@/lib/metadata/display";

export const SONG_TROUBLE_MS = 6000;

export type SongQuestion =
  | {
      readonly attempt: AbortController;
      readonly phase: "listening" | "looking-up";
    }
  | { readonly phase: "found"; readonly song: RecognizedSong }
  | { readonly phase: "trouble"; readonly text: string };

type Asked = {
  readonly opener: HTMLElement | null;
  readonly question: SongQuestion;
  readonly station: string;
};

const songQuestions = new Store<Readonly<Record<string, Asked | undefined>>>(
  {}
);
const songAnnouncement = new Store("");

function spoken(question: SongQuestion): string {
  switch (question.phase) {
    case "found": {
      const { artist, title } = question.song;
      return `This is ${title}${artist ? ` by ${artist}` : ""}. Kept in Found songs.`;
    }
    case "trouble": {
      return question.text;
    }
    default: {
      return "Listening";
    }
  }
}

function put(place: string, asked: Asked | undefined) {
  songQuestions.setState((all) => ({ ...all, [place]: asked }));
  songAnnouncement.setState(() => (asked ? spoken(asked.question) : ""));
}

export const useSongAnnouncement = (): string => useSelector(songAnnouncement);

export const announceSong = (text: string) =>
  songAnnouncement.setState(() => text);

export const stationKey = (radio: Radio): string =>
  radio.publicId ?? radio.streamUrl;

export function useSongQuestion(
  place: string,
  station: string
): SongQuestion | null {
  return useSelector(songQuestions, (all) => {
    const asked = all[place];
    return asked?.station === station ? asked.question : null;
  });
}

export const SONG_LASTS_MS = 4 * 60_000;
const songsOnAir = new Store<Readonly<Record<string, OnAir | undefined>>>({});

export const songOnAir = (radio: Radio | null): OnAir | undefined =>
  songsOnAir.state[radio ? stationKey(radio) : ""];
export const useSongOnAir = (radio: Radio | null): OnAir | undefined =>
  useSelector(songsOnAir, () => songOnAir(radio));

function putOnAir(
  station: string,
  { artist, artworkUrl, title }: RecognizedSong
) {
  const song: OnAir = {
    ...(artist ? { artist } : {}),
    images: artworkUrl ? [{ url: artworkUrl }] : [],
    title,
  };
  songsOnAir.setState((all) => ({ ...all, [station]: song }));
  setTimeout(() => {
    songsOnAir.setState((all) =>
      all[station] === song ? { ...all, [station]: undefined } : all
    );
  }, SONG_LASTS_MS);
}

export function stopSongQuestion(place: string): void {
  const question = songQuestions.state[place]?.question;
  if (question && "attempt" in question) {
    question.attempt.abort();
    put(place, undefined);
  }
}

export function closeSongQuestion(place: string, byHand = false): void {
  const opener = songQuestions.state[place]?.opener;
  stopSongQuestion(place);
  put(place, undefined);
  if (byHand) {
    opener?.focus();
  }
}

const lines = new Map<string, number>();

export function followStation(place: string, station: string): () => void {
  const asked = songQuestions.state[place];
  if (asked && asked.station !== station) {
    closeSongQuestion(place);
  }
  lines.set(place, (lines.get(place) ?? 0) + 1);
  return () => {
    const left = (lines.get(place) ?? 1) - 1;
    lines.set(place, left);
    if (left === 0) {
      stopSongQuestion(place);
    }
  };
}

export async function askSong(
  place: string,
  radio: Radio,
  soundId: string,
  opener: HTMLElement | null = null
): Promise<void> {
  const station = stationKey(radio);
  stopSongQuestion(place);
  const attempt = new AbortController();
  const show = (question: SongQuestion): Asked => {
    const asked = { opener, question, station };
    put(place, asked);
    return asked;
  };
  const showTrouble = (text: string) => {
    const asked = show({ phase: "trouble", text });
    setTimeout(() => {
      if (songQuestions.state[place] === asked) {
        put(place, undefined);
      }
    }, SONG_TROUBLE_MS);
  };
  show({ attempt, phase: "listening" });
  try {
    const { identifySound } = await import("@/lib/recognize/identify-sound");
    const onHeard = () => show({ attempt, phase: "looking-up" });
    const song = await identifySound(soundId, onHeard, attempt.signal);
    if (song) {
      keepSong(song, radio.name);
      putOnAir(station, song);
      show({ phase: "found", song });
    } else {
      showTrouble("Don't know this one. Try again in a bit.");
    }
  } catch (error) {
    if (!attempt.signal.aborted) {
      showTrouble(
        error instanceof AppError
          ? error.safeMessage
          : "Couldn't look it up. Try again in a bit."
      );
    }
  }
}
