import { cn, MediaArtwork } from "@avoid.quest/ui";
import { RadioIcon } from "lucide-react";

import { squareLogos } from "@/lib/metadata/display";

type RadioLogoProps = {
  logoUrl?: string;
  name: string;
  size?: "sm" | "md" | "lg" | "xl" | "2xl" | "3xl" | "4xl";
  className?: string;
  fallbackIcon?: React.ReactNode;
  /** In rows that already show the name beside the logo: empty alt text. */
  decorative?: boolean;
};

const sizeMap = {
  "2xl": "size-24",
  "3xl": "size-28",
  "4xl": "size-52",
  lg: "size-12",
  md: "size-10",
  sm: "size-8",
  xl: "size-20",
};

const iconSizeMap = {
  "2xl": "size-7",
  "3xl": "size-8",
  "4xl": "size-12",
  lg: "size-5",
  md: "size-4",
  sm: "size-4",
  xl: "size-6",
};

const imagePaddingMap = {
  "2xl": "[&>img]:p-1",
  "3xl": "[&>img]:p-1.5",
  "4xl": "[&>img]:p-2",
  lg: "[&>img]:p-0.5",
  md: "[&>img]:p-0.5",
  sm: "[&>img]:p-0.5",
  xl: "[&>img]:p-1",
};

/** A station's logo, whole, whatever its shape. */
export function RadioLogo({
  logoUrl,
  name,
  decorative = false,
  size = "md",
  className,
  fallbackIcon,
}: RadioLogoProps) {
  const square = logoUrl ? squareLogos[logoUrl] : undefined;
  return (
    <MediaArtwork
      alt={decorative ? "" : `${name} logo`}
      className={cn(
        "border-border/70 rounded-sm border",
        sizeMap[size],
        // The lock screen needs more room around it than a place this small.
        square
          ? "[&>img]:scale-135"
          : ["[&>img]:object-contain", imagePaddingMap[size]],
        className
      )}
      fallback={
        <span className="flex size-full items-center justify-center">
          {fallbackIcon || (
            <RadioIcon
              className={cn(iconSizeMap[size], "text-muted-foreground")}
            />
          )}
        </span>
      }
      src={square ?? logoUrl}
      title={name}
    />
  );
}
