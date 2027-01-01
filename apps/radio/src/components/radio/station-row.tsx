import { cn } from "@avoid.quest/ui";

import type { Radio } from "@/lib/audio";
import { showLine } from "@/lib/metadata/display";
import type { LiveStatus } from "@/lib/metadata/types";

export const stationRowClassName =
  "group flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 transition-colors hover:bg-muted/40 has-[[data-state=open]]:bg-muted/40";

export const stationRowButtonClassName =
  "flex min-w-0 flex-1 items-center gap-3 rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export const stationRowButtonOnlyClassName = cn(
  stationRowClassName,
  "focus-visible:ring-ring/50 gap-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-inset"
);

export function formatLocation(
  place: string | undefined,
  country: string | undefined
): string {
  const distinctPlace =
    place?.toLocaleLowerCase() === country?.toLocaleLowerCase()
      ? undefined
      : place;
  return [distinctPlace, country].filter(Boolean).join(", ");
}

export function stationFallbackSubtitle(radio: Radio): string | undefined {
  return (
    formatLocation(radio.placeTitle, radio.countryTitle) ||
    radio.description?.trim() ||
    undefined
  );
}

export const stationLine = (
  radio: Radio,
  metadata: LiveStatus | null | undefined
): string | undefined => showLine(metadata) || stationFallbackSubtitle(radio);

export function StationRowText({
  title,
  isCurrent = false,
  indicator,
  children,
}: {
  title: string;
  isCurrent?: boolean;
  indicator?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1.5">
        <p
          className={cn(
            "truncate text-sm leading-snug",
            isCurrent && "font-semibold"
          )}
          dir="auto"
        >
          {title}
        </p>
        {indicator}
      </div>
      {children}
    </div>
  );
}

export function StationRowSubtitle({
  children,
}: {
  children?: React.ReactNode;
}) {
  if (!children) {
    return null;
  }
  return (
    <p
      className="text-muted-foreground mt-0.5 truncate text-xs leading-snug"
      dir="auto"
      title={typeof children === "string" ? children : undefined}
    >
      {children}
    </p>
  );
}
