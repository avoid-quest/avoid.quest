import { pickImage } from "@avoid.quest/sources";

import type { Radio } from "@/lib/audio";
import { radios } from "@/lib/const";
import { playingName } from "@/lib/external-url/metadata-helpers";

import type { LiveStatus } from "./types";

export const IDLE_RADIO_DOCUMENT_TITLE = "radio — avoid.quest";
export const RADIO_DOCUMENT_TITLE_SUFFIX = " — radio.avoid.quest";
const MAX_DOCUMENT_TITLE_LENGTH = 120;

export function formatNowPlaying(
  metadata: LiveStatus | null | undefined
): string | null {
  if (!metadata) {
    return null;
  }
  if (metadata.artist && metadata.title) {
    return `${metadata.artist} - ${metadata.title}`;
  }

  return metadata.title || metadata.artist || null;
}

export function sameText(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  return (
    Boolean(a && b) &&
    a?.trim().toLocaleLowerCase() === b?.trim().toLocaleLowerCase()
  );
}

export function showLine(
  metadata: Pick<LiveStatus, "artist" | "title"> | null | undefined
): string {
  const { artist, title } = metadata ?? {};
  return [title, sameText(artist, title) ? null : artist]
    .filter(Boolean)
    .join(" · ");
}

function truncateTitle(value: string): string {
  return value.length > MAX_DOCUMENT_TITLE_LENGTH
    ? `${value.slice(0, MAX_DOCUMENT_TITLE_LENGTH - 1)}…`
    : value;
}

export function formatRadioDocumentTitle(input: {
  radio: Radio | null;
  isPlaying: boolean;
  metadata?: LiveStatus | null;
}): string {
  if (!(input.radio && input.isPlaying)) {
    return IDLE_RADIO_DOCUMENT_TITLE;
  }
  const title = input.metadata?.title || input.radio.name;
  return `${truncateTitle(title)}${RADIO_DOCUMENT_TITLE_SUFFIX}`;
}

export type OnAir = Pick<LiveStatus, "artist" | "images" | "title">;

export const squareLogos: Partial<Record<string, string>> = Object.fromEntries(
  radios.flatMap(({ logoUrl, publicId }) =>
    logoUrl ? [[logoUrl, `/station-logos/${publicId}.png`]] : []
  )
);

export function getArtwork(
  { logoUrl, platformMetadata }: Radio,
  onAir?: OnAir | null
): readonly MediaImage[] {
  const album =
    platformMetadata && "artwork" in platformMetadata
      ? platformMetadata.artwork
      : undefined;
  const src =
    pickImage(onAir?.images, { width: 512 })?.url ||
    album ||
    (logoUrl && (squareLogos[logoUrl] ?? logoUrl));
  return src ? [{ src }] : [];
}

export function getMediaSessionText(input: {
  radio: Radio;
  metadata?: OnAir | null;
}): { album?: string; artist: string; title: string } {
  const { metadata, radio } = input;
  const { description, name, placeTitle, platformMetadata } = radio;
  const title = metadata?.title || metadata?.artist || playingName(radio);
  const known =
    metadata?.artist ||
    (platformMetadata && "artist" in platformMetadata
      ? platformMetadata.artist
      : undefined);
  const artist = known?.trim();
  const isApart = name !== title;
  if (artist && artist.toLocaleLowerCase() !== title.toLocaleLowerCase()) {
    return { ...(isApart ? { album: name } : {}), artist, title };
  }
  return {
    artist: isApart ? name : description || placeTitle || name,
    title,
  };
}
