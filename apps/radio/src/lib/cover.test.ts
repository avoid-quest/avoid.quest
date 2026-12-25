import { expect, test } from "bun:test";

import { artworkOf, coverOf, thumbnailOf } from "@/lib/cover";

const at = (size: number) => ({
  height: size,
  url: `https://i1.sndcdn.com/artworks-1-t${size}x${size}.jpg`,
  width: size,
});

test("a row asks for a small cover and the player for a large one", () => {
  const item = { images: [at(1080), at(500), at(200)] };
  expect(thumbnailOf(item)).toEqual({ thumbnail: at(200).url });
  expect(artworkOf(item)).toEqual({ artwork: at(500).url });
  expect(coverOf(item)).toEqual({
    artwork: at(500).url,
    thumbnail: at(200).url,
  });
});

test("a cover of one size is the same everywhere, and none stays none", () => {
  const url = "https://radioblackout.org/wp-content/uploads/a.png";
  expect(thumbnailOf({ images: [{ url }] })).toEqual({ thumbnail: url });
  expect(artworkOf({ images: [{ url }] })).toEqual({ artwork: url });
  expect(thumbnailOf({})).toEqual({});
  expect(artworkOf(undefined)).toEqual({});
});
