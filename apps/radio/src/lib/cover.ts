import type { SourceItem } from "@avoid.quest/sources";
import { pickImage } from "@avoid.quest/sources";

type Pictured = Pick<SourceItem, "images"> | undefined;

/** The cover in a row, which is 40 px wide on screens with up to three pixels to one. */
export function thumbnailOf(item: Pictured): { thumbnail?: string } {
  const thumbnail = pickImage(item?.images, { width: 120 })?.url;
  return thumbnail ? { thumbnail } : {};
}

/** The cover of what plays: the player's own, and the lock screen's. */
export function artworkOf(item: Pictured): { artwork?: string } {
  const artwork = pickImage(item?.images, { width: 500 })?.url;
  return artwork ? { artwork } : {};
}

/** The cover of what is opened: large for the player, and as its row had it for a deck. */
export const coverOf = (item: Pictured) => ({
  ...artworkOf(item),
  ...thumbnailOf(item),
});
