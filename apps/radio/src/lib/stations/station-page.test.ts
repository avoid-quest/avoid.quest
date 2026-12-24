import { expect, test } from "bun:test";

import { testNetwork } from "@/lib/metadata/test-network";
import { makeMetadataRuntime } from "@/lib/worker-runtime";

import { readStationPage } from "./station-page";

const PAGE = "https://radio.example/";

function read(html: string) {
  const { calls, fetchImpl } = testNetwork((url) => {
    if (url === PAGE) {
      return new Response(html, { headers: { "content-type": "text/html" } });
    }
    return url.endsWith(".mp3")
      ? new Response("sound", { headers: { "content-type": "audio/mpeg" } })
      : new Response(null, { status: 404 });
  });
  return {
    calls,
    page: makeMetadataRuntime(fetchImpl).runPromise(readStationPage(PAGE)),
  };
}

const HEAD = `<title>Example FM</title>
  <meta name="description" content="Independent radio from Example City.">
  <link rel="apple-touch-icon" href="/icon.png">`;

test("reads a station from its page, best stream first and without its videos", async () => {
  const { calls, page } = read(
    `${HEAD}<video src="/trailer.mp4"></video>
     <audio src="/live.mp3"></audio><a href="/archive/show.mp3">Last show</a>`
  );
  expect(await page).toEqual({
    description: "Independent radio from Example City.",
    logoUrl: "https://radio.example/icon.png",
    name: "Example FM",
    streams: ["live.mp3", "archive/show.mp3"].map((path) => ({
      label: `PROGRESSIVE · https://radio.example/${path}`,
      url: `https://radio.example/${path}`,
    })),
  });
  expect(calls).toEqual([PAGE]);
});

test("still names a station whose player only its scripts know", async () => {
  const { calls, page } = read(`${HEAD}<div id="app"></div>`);
  expect(await page).toMatchObject({ name: "Example FM", streams: [] });
  expect(calls).toEqual([PAGE]);
});

test("reads no page inside a private network", async () => {
  const { calls, fetchImpl } = testNetwork(() => new Response("secret"), {
    addressOf: () => "10.0.0.8",
  });
  await expect(
    makeMetadataRuntime(fetchImpl).runPromise(readStationPage(PAGE))
  ).rejects.toMatchObject({ _tag: "Blocked", reason: "ssrf" });
  expect(calls).toEqual([]);
});
