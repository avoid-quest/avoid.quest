import { expect, test } from "bun:test";

import type { UnifiedSearchResult } from "@/lib/platform-types";

import { songQuery, songVersions } from "./match-song";

type Row = [
  title: string,
  uploader: string,
  seconds?: number,
  platform?: UnifiedSearchResult["platform"],
];

const results = (rows: Row[]): UnifiedSearchResult[] =>
  rows.map(([title, artist, duration, platform = "soundcloud"], index) => ({
    artist,
    duration,
    id: String(index),
    platform,
    title,
    type: "track",
    url: `https://example.com/${index}`,
  }));

/** The titles that count as the song, the best first; "?" marks one that isn't certain. */
const versions = (artist: string | undefined, title: string, rows: Row[]) =>
  songVersions({ artist, title }, results(rows)).map(
    (version) =>
      `${version.isCertain ? "" : "? "}${version.title} | ${version.artist}`
  );

// What the platforms really answered, in December 2026.
test("finds the song itself among its remixes, covers and copies", () => {
  expect(
    versions("Aphex Twin", "Xtal", [
      [
        "APHEX TWIN - XTAL (CRYINGFACE REMIX)",
        "CRYINGFACE",
        undefined,
        "bandcamp",
      ],
      ["aphex twin - xtal (nightcore)", "qeezch", 255],
      ["Aphex twin - Xtal - Slowed", "idk bro", 409],
      ["Aphex Twin – Xtal.mp3", "xclely", 293],
      ["Xtal", "aphextwin", 293],
      ["Xtal", "dibbeddib", 293],
      ["Aphex Twin - Xtal (Æ Xtended miX)", "Abyssal Eel", 580, "youtube"],
      ["Aphex Twin - Xtal (2 Hour Loop)", "David524", 7440, "youtube"],
      ["Aphex Twin - Xtal (HQ)", "pigsfood27", 295, "youtube"],
    ])
  ).toEqual([
    "Xtal | aphextwin",
    "Aphex Twin – Xtal.mp3 | xclely",
    "Aphex Twin - Xtal (HQ) | pigsfood27",
  ]);
  expect(
    versions("Aphex Twin", "Avril 14th", [
      [
        "Aphex Twin – Avril 14th | Josh Cohen (Solo Piano)",
        "Josh Cohen",
        130,
        "youtube",
      ],
      [
        "avril 14th half speed alternative version [re-recorded 2009 Nagra]",
        "aphextwin",
        307,
      ],
      ["Avril 14th (Extended)", "Patrick Bennett", 1866, "youtube"],
      ["Avril 14th", "Aphex Twin - Topic", 126, "youtube"],
    ])
  ).toEqual(["Avril 14th | Aphex Twin - Topic"]);
});

test("takes the version that was asked for, however it is spelled", () => {
  const rows: Row[] = [
    ["Domina (Maurizio Mix)", "Maurizio", 792],
    [
      "maurizio - domina (carl craig's mind mix) (2thornz crawler)",
      "2thornz",
      890,
    ],
    ["Domina (Carl Craig's Mind Mix)", "Maurizio", 648],
    ["Domina", "Maurizio", 700],
  ];
  expect(versions("Maurizio", "Domina (C. Craig's Mind Mix)", rows)).toEqual([
    "Domina (Carl Craig's Mind Mix) | Maurizio",
  ]);
  expect(versions("Maurizio", "Domina", rows)).toEqual(["Domina | Maurizio"]);
  expect(
    versions("Dinosaur L", "Go Bang (François K Mix)", [
      ["Go Bang", "Dinosaur L", 400],
      ["#5 Go Bang! (Francois K Mix)", "Dinosaur L - Topic", 455, "youtube"],
    ])
  ).toEqual(["#5 Go Bang! (Francois K Mix) | Dinosaur L - Topic"]);
});

test("another name for the same recording is the same recording", () => {
  expect(
    versions("Donna Summer", "I Feel Love - Single Version", [
      ['I Feel Love (12" Version)', "Donna Summer", 493],
      ["I Feel Love (D.Tzere Edit)", "D.Tzere", 334],
      [
        "Donna Summer - I Feel Love (Official Music Video)",
        "Streetwalker",
        226,
        "youtube",
      ],
      ["I Feel Love", "Donna Summer", 341, "youtube"],
    ])
  ).toEqual([
    'I Feel Love (12" Version) | Donna Summer',
    "I Feel Love | Donna Summer",
    "? Donna Summer - I Feel Love (Official Music Video) | Streetwalker",
  ]);
  expect(
    versions("Massive Attack", "Teardrop (feat. Elizabeth Fraser)", [
      ["Massive Attack - Teardrop x Kelela - The High (mashup)", "okay", 300],
      [
        "Massive Attack with Elizabeth Fraser - Teardrop",
        "a fan",
        331,
        "youtube",
      ],
      [
        "Massive Attack (Elizabeth Fraser) ~ Teardrop",
        "steelyman08",
        328,
        "youtube",
      ],
      [
        "Massive Attack - Teardrop (Live From Abbey Road Studios 2006)",
        "Massive Attack",
        336,
      ],
    ])
  ).toEqual([
    "Massive Attack with Elizabeth Fraser - Teardrop | a fan",
    "Massive Attack (Elizabeth Fraser) ~ Teardrop | steelyman08",
  ]);
  expect(
    versions(
      "The Rolling Stones",
      "(I Can't Get No) Satisfaction - Mono Version",
      [
        ["(I Can't Get No) Satisfaction (Mono)", "The Rolling Stones", 224],
        ["Rolling Stones, [I Can’t Get No] Satisfaction", "somebody", 225],
      ]
    )
  ).toHaveLength(2);
});

test("an upload by somebody else has to be as long as another one", () => {
  const rows: Row[] = [
    ["Astrud Gilberto - Água De Beber (1965)", "Slowcords 4", 159],
    ["Astrud Gilberto - Agua De beber", "Funkinova", 180],
    ["Astrud Gilberto - Água de Beber", "Smile892011", 143, "youtube"],
  ];
  const song = [
    "Astrud Gilberto",
    "Água de Beber (feat. Antônio Carlos Jobim)",
  ] as const;
  expect(versions(...song, rows).every((row) => row.startsWith("?"))).toBe(
    true
  );
  expect(
    versions(...song, [
      ...rows,
      ["Agua de beber & Antônio Carlos Jobim", "Astrud Gilberto", 141],
    ]).filter((row) => !row.startsWith("?"))
  ).toEqual([
    "Agua de beber & Antônio Carlos Jobim | Astrud Gilberto",
    "Astrud Gilberto - Água de Beber | Smile892011",
  ]);
});

test("somebody else playing the song isn't the song", () => {
  expect(
    versions("John Coltrane", "Naima", [
      ["Naima (John Coltrane)", "Daniel Moran 7", 380],
      ["Naima (John Coltrane)", "Afloreybah Jazz Quartet", 382],
      ["John Coltrane - Naima", "Fleur Inverse", undefined, "bandcamp"],
      ["Naima", "John Coltrane Tribute Band", 380],
      ["Naima", "Coltrane", 380],
    ])
  ).toEqual([]);
  expect(
    versions("Air", "La Femme d'Argent", [
      ["La femme d'argent", "Air, Fred Diamant", undefined, "bandcamp"],
    ])
  ).toEqual([]);
});

test("the certain ones go first, and sound goes before video", () => {
  expect(
    versions("Aphex Twin", "Windowlicker", [
      ["Aphex Twin - Windowlicker", "Vlashor", 569],
      [
        "Aphex Twin - Windowlicker (Official Video)",
        "Earthman",
        360,
        "youtube",
      ],
      [
        "Aphex Twin - Windowlicker (Radio Edit) (Video)",
        "MassTV",
        361,
        "youtube",
      ],
      ["Windowlicker", "Aphex Twin", 1300],
    ])
  ).toEqual([
    "Aphex Twin - Windowlicker (Official Video) | Earthman",
    "Aphex Twin - Windowlicker (Radio Edit) (Video) | MassTV",
    "? Aphex Twin - Windowlicker | Vlashor",
  ]);
  expect(
    versions("Massive Attack", "Teardrop", [
      ["Teardrop (Official Video)", "Massive Attack", 285, "youtube"],
      ["Teardrop", "Massive Attack", 331, "youtube"],
    ])
  ).toEqual([
    "Teardrop | Massive Attack",
    "Teardrop (Official Video) | Massive Attack",
  ]);
  expect(
    versions("UB40", "Kingston Town", [
      ["Kingston Town - UB40", "UB4D Tribute Band", 231],
      ["UB40 - Kingston Town (Lyrics)", "Country Waves", 231, "youtube"],
    ])
  ).toEqual(["? UB40 - Kingston Town (Lyrics) | Country Waves"]);
});

test("another song of the same name or number isn't it either", () => {
  expect(
    versions("New Order", "Blue Monday (2015 Remaster)", [
      ["Blue Monday '88", "New Order", 245],
      ["04 Blue Monday", "New Order", 449],
      ["Blue Monday Blues", "New Order", 300],
      ["Blue Monday", "Fats Domino", 140],
      ["Blue Monday", "New Order", 30],
    ])
  ).toEqual(["04 Blue Monday | New Order"]);
  expect(
    versions("808 State", "Pacific State", [
      ["808 State - Pacific State", "808 State", 352],
    ])
  ).toHaveLength(1);
});

test("without an artist or a readable title, nothing is certain", () => {
  expect(versions(undefined, "Xtal", [["Xtal", "aphextwin", 293]])).toEqual([]);
  expect(versions("!!!", "?", [["?", "!!!", 200]])).toEqual([]);
});

test("types what people type", () => {
  const typed: [string, string | undefined, string][] = [
    ["Melkweg (Original Mix)", "Kimito Lopez", "Kimito Lopez Melkweg"],
    [
      "Teardrop (feat. Elizabeth Fraser)",
      "Massive Attack",
      "Massive Attack Teardrop",
    ],
    ["Titanium ft. Sia", "David Guetta", "David Guetta Titanium"],
    ["Kingston Town (2009 Remaster)", "UB40", "UB40 Kingston Town"],
    [
      "I Feel Love - Single Version",
      "Donna Summer",
      "Donna Summer I Feel Love",
    ],
    [
      "Domina (C. Craig's Mind Mix)",
      "Maurizio",
      "Maurizio Domina (C. Craig's Mind Mix)",
    ],
    [
      "(I Can't Get No) Satisfaction",
      "The Rolling Stones",
      "The Rolling Stones (I Can't Get No) Satisfaction",
    ],
    ["Xtal", undefined, "Xtal"],
  ];
  for (const [title, artist, query] of typed) {
    expect(songQuery({ artist, title })).toBe(query);
  }
  expect(songQuery({ artist: "A", title: "b ".repeat(300) })).toHaveLength(200);
});
