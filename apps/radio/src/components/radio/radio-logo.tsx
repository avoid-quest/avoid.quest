import { cn, MediaArtwork } from "@avoid.quest/ui";
import { RadioIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { squareLogos } from "@/lib/metadata/display";

type RadioLogoProps = Pick<
  ComponentProps<typeof MediaArtwork>,
  "corners" | "outline"
> & {
  logoUrl?: string;
  name: string;
  /** `full` is as large as the place it stands in. */
  size?: "sm" | "md" | "full";
  fallbackIcon?: React.ReactNode;
  /** In rows that already show the name beside the logo: empty alt text. */
  decorative?: boolean;
};

/** A station's logo, whole, whatever its shape. */
export function RadioLogo({
  corners = "sm",
  logoUrl,
  name,
  decorative = false,
  outline = true,
  size = "md",
  fallbackIcon,
}: RadioLogoProps) {
  const square = logoUrl ? squareLogos[logoUrl] : undefined;
  return (
    <MediaArtwork
      alt={decorative ? "" : `${name} logo`}
      className={cn(
        size === "sm" && "size-8",
        size === "md" && "size-10",
        size === "full" && "size-full",
        // The lock screen needs more room around a square one than a place this small.
        // oxlint-disable-next-line shadcn/no-restyle -- kit: a MediaArtwork's picture reaches its edges; a logo that isn't square keeps 2 px from them. Room around a whole picture would replace this.
        square ? "[&>img]:scale-135" : "[&>img]:p-0.5"
      )}
      corners={corners}
      fallback={
        <span className="flex size-full items-center justify-center">
          {fallbackIcon || (
            <RadioIcon className="text-muted-foreground size-4" />
          )}
        </span>
      }
      fit={square ? "cover" : "contain"}
      outline={outline}
      src={square ?? logoUrl}
      title={name}
    />
  );
}
