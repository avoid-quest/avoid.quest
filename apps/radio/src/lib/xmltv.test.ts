import { expect, test } from "bun:test";

import type { BroadcastProgramme } from "@avoid.quest/sources";
// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";

import { radios } from "./const";
import { getPublicKodiStations } from "./kodi-playlist";
import { renderXmltv } from "./xmltv";

test("XMLTV escapes XML 1.0 text/attributes and aligns channel IDs with M3U", () => {
  const now = Date.parse("2026-10-23T12:30:00Z");
  const stations = getPublicKodiStations(radios);
  const [first] = stations;
  if (!first) {
    throw new Error("Expected default stations");
  }
  const station = {
    ...first,
    id: 'a&"<b>',
    name: "Name & <station>",
    logoUrl: 'https://example.com/logo?a=1&b="2"',
  };
  const programme: BroadcastProgramme = {
    title: 'Show & <title> "quoted" 🎧\u0001\uD800',
    description: "A & B <live>",
    images: [{ url: "https://example.com/art?a=1&b=2" }],
    categories: ["Jazz & Soul"],
    start: now - 30 * 60_000,
    end: now + 30 * 60_000,
  };
  const xml = renderXmltv(
    [station, ...stations],
    new Map([
      [station.id, [programme]],
      ["unknown-channel", [programme]],
    ]),
    now
  );
  const dom = new JSDOM(xml, { contentType: "text/xml" });
  const doc = dom.window.document;
  expect(
    [...doc.querySelectorAll("channel")].map((channel) => channel.id)
  ).toEqual([station.id, ...stations.map((entry) => entry.id)]);
  expect(doc.querySelectorAll("programme")).toHaveLength(1);
  const slot = doc.querySelector("programme");
  expect(slot?.getAttribute("channel")).toBe(station.id);
  expect(slot?.getAttribute("start")).toBe("20261023120000 +0000");
  expect(slot?.getAttribute("stop")).toBe("20261023130000 +0000");
  expect(slot?.querySelector("title")?.textContent).toBe(
    'Show & <title> "quoted" 🎧'
  );
  expect(slot?.querySelector("desc")?.textContent).toBe("A & B <live>");
  expect(slot?.querySelector("icon")?.getAttribute("src")).toBe(
    programme.images?.[0]?.url ?? null
  );
  dom.window.close();
});

test("the guide holds the shows of the coming day, 48 at most", () => {
  const now = Date.parse("2026-10-23T12:30:00Z");
  const hour = 60 * 60_000;
  const [station] = getPublicKodiStations(radios);
  if (!station) {
    throw new Error("Expected default stations");
  }
  const titles = (programmes: BroadcastProgramme[]) =>
    [
      ...renderXmltv(
        [station],
        new Map([[station.id, programmes]]),
        now
      ).matchAll(/<title>(?<title>.*?)<\/title>/gu),
    ].map(({ groups }) => groups?.title);
  expect(
    titles([
      { end: now, start: now - hour, title: "Over" },
      { end: now + 1, start: now - hour, title: "On air" },
      { end: now + 2 * hour, title: "Without a start" },
      { start: now + hour, title: "Without an end" },
      { end: now + 26 * hour, start: now + hour, title: "Longer than a day" },
      { end: now + 25 * hour, start: now + 24 * hour - 1, title: "Tomorrow" },
      { end: now + 25 * hour, start: now + 24 * hour, title: "Later" },
    ])
  ).toEqual(["On air", "Tomorrow"]);
  expect(
    titles(
      Array.from({ length: 60 }, (_, index) => ({
        end: now + (index + 1) * 60_000,
        start: now + index * 60_000,
        title: `Show ${index}`,
      }))
    )
  ).toHaveLength(48);
});
