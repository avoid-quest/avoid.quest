import { MediaArtwork, usePictured } from "@avoid.quest/ui";

import type { Radio } from "@/lib/audio";
import { rowPictureOf } from "@/lib/metadata/last-on-air";
import type { LiveStatus } from "@/lib/metadata/types";

import { RadioLogo } from "./radio-logo";

/** What a row shows of a station. When a show changes, its name waits for its picture. */
export function useRowShow(metadata: LiveStatus | null) {
  const shown = usePictured(metadata, rowPictureOf(metadata));
  return { metadata: shown, picture: rowPictureOf(shown) };
}

/** What is on in a row: the show's picture, or the station's logo. */
export function StationPicture({
  picture,
  radio,
}: {
  picture: string | undefined;
  radio: Radio;
}) {
  return (
    <MediaArtwork
      alt=""
      className="size-10"
      corners="sm"
      fallback={
        <RadioLogo
          corners="none"
          decorative
          logoUrl={radio.logoUrl}
          name={radio.name}
          outline={false}
          size="full"
        />
      }
      outline
      src={picture}
      title={radio.name}
    />
  );
}
