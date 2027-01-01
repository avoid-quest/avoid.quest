import type { SourceItem } from "@avoid.quest/sources";
import { pickImage } from "@avoid.quest/sources";

type Pictured = Pick<SourceItem, "images"> | undefined;

export function thumbnailOf(item: Pictured): { thumbnail?: string } {
  const thumbnail = pickImage(item?.images, { width: 120 })?.url;
  return thumbnail ? { thumbnail } : {};
}

export function artworkOf(item: Pictured): { artwork?: string } {
  const artwork = pickImage(item?.images, { width: 500 })?.url;
  return artwork ? { artwork } : {};
}

export const coverOf = (item: Pictured) => ({
  ...artworkOf(item),
  ...thumbnailOf(item),
});
