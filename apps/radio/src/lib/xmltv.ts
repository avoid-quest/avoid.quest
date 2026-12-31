import type { BroadcastProgramme } from "@avoid.quest/sources";

import type { PublicStation } from "./kodi-playlist";

const DAY_MS = 24 * 60 * 60_000;
const MAX_PROGRAMMES_PER_CHANNEL = 48;
const INVALID_XML_CHARACTER =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: XML 1.0 forbids these characters even when escaped.
  /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

function xml(value: string): string {
  return value
    .replaceAll(INVALID_XML_CHARACTER, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function timestamp(value: number): string {
  return `${new Date(value).toISOString().slice(0, 19).replaceAll(/[-:T]/gu, "")} +0000`;
}

type TimedProgramme = BroadcastProgramme & { end: number; start: number };

/** Kit sorts and cleans a schedule; a player gets the shows of the coming day. */
function comingDay(
  programmes: readonly BroadcastProgramme[],
  now: number
): TimedProgramme[] {
  return programmes
    .filter(
      (programme): programme is TimedProgramme =>
        programme.start !== undefined &&
        programme.end !== undefined &&
        programme.end > now &&
        programme.end - programme.start <= DAY_MS &&
        programme.start < now + DAY_MS
    )
    .slice(0, MAX_PROGRAMMES_PER_CHANNEL);
}

function appendProgrammeLines(
  lines: string[],
  stationId: string,
  programme: TimedProgramme
) {
  lines.push(
    `<programme start="${timestamp(programme.start)}" stop="${timestamp(programme.end)}" channel="${xml(stationId)}">`,
    `<title>${xml(programme.title)}</title>`
  );
  if (programme.description) {
    lines.push(`<desc>${xml(programme.description)}</desc>`);
  }
  for (const category of programme.categories ?? []) {
    lines.push(`<category>${xml(category)}</category>`);
  }
  const artworkUrl = programme.images?.[0]?.url;
  if (artworkUrl) {
    lines.push(`<icon src="${xml(artworkUrl)}"/>`);
  }
  lines.push("</programme>");
}

/** XMLTV element order follows xmltv.dtd; all instants are explicit UTC. */
export function renderXmltv(
  stations: PublicStation[],
  schedules: ReadonlyMap<string, readonly BroadcastProgramme[]>,
  now: number
): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<tv generator-info-name="avoid radio">',
  ];
  for (const station of stations) {
    lines.push(
      `<channel id="${xml(station.id)}"><display-name>${xml(station.name)}</display-name>${station.logoUrl ? `<icon src="${xml(station.logoUrl)}"/>` : ""}</channel>`
    );
  }
  for (const station of stations) {
    for (const programme of comingDay(schedules.get(station.id) ?? [], now)) {
      appendProgrammeLines(lines, station.id, programme);
    }
  }
  return `${lines.join("\n")}\n</tv>\n`;
}
