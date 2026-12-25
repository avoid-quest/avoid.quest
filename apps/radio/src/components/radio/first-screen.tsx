import { cn } from "@avoid.quest/ui";
import { useLocation } from "@tanstack/react-router";

import { readRows } from "@/lib/collections/stored-rows";
import { radios } from "@/lib/const";
import { useIsFirstScreenUp } from "@/lib/first-screen";
import { squareLogos } from "@/lib/metadata/display";
import { openingFiles } from "@/lib/opening-files";

import { startFirstScreen } from "./first-screen-script";
import {
  RadioLoadingSkeleton,
  SingleRadioLoadingSkeleton,
} from "./radio-loading-skeleton";
import { RadioLogo } from "./radio-logo";
import { SearchField } from "./search-field";
import {
  formatLocation,
  StationRowSubtitle,
  StationRowText,
  stationFallbackSubtitle,
  stationRowButtonClassName,
  stationRowClassName,
} from "./station-row";

const defaultRadios = radios.toSorted(
  (a, b) => (a.order ?? 0) - (b.order ?? 0)
);

/** Drawn by the server only; its script runs before the browser paints it. */
export function FirstScreenMarkup() {
  return (
    <>
      <div className="h-full" data-mode="single">
        <SingleRadioLoadingSkeleton
          search={<SearchField autoComplete="off" />}
          stations={
            <div
              className="flex min-h-0 flex-1 [scrollbar-width:none] flex-col gap-1 overflow-y-auto px-1.5 pb-1.5"
              data-stations
            >
              {defaultRadios.map((radio) => (
                <div
                  className={cn(
                    stationRowClassName,
                    "has-aria-[current=true]:bg-muted/40 shrink-0"
                  )}
                  key={radio.name}
                >
                  <button
                    className={cn(
                      stationRowButtonClassName,
                      "aria-[current=true]:[&_p:first-child]:font-semibold"
                    )}
                    data-station={radio.name}
                    type="button"
                  >
                    <RadioLogo decorative name={radio.name} />
                    <StationRowText title={radio.name}>
                      <StationRowSubtitle>
                        {stationFallbackSubtitle(radio)}
                      </StationRowSubtitle>
                    </StationRowText>
                  </button>
                  {/* The app's two row buttons go here. */}
                  <div className="w-14.5 shrink-0" />
                </div>
              ))}
            </div>
          }
        />
      </div>
      <div className="h-full" data-mode="dj" hidden>
        <RadioLoadingSkeleton mode="dj" />
      </div>
      <div className="h-full" data-mode="node" hidden>
        <RadioLoadingSkeleton mode="node" />
      </div>
      <script
        // oxlint-disable-next-line react/no-danger -- our own functions as text; no listener data is in it
        dangerouslySetInnerHTML={{
          __html: `(${String(startFirstScreen)})(document.currentScript.parentElement,${String(formatLocation)},${String(readRows)},${JSON.stringify(openingFiles)},${JSON.stringify(squareLogos)})`,
        }}
      />
    </>
  );
}

/** The page's first screen over `children`, until they have something to show. */
export function FirstScreen({ children }: { children: React.ReactNode }) {
  const isHome = useLocation({ select: ({ pathname }) => pathname === "/" });
  const isUp = useIsFirstScreenUp() && isHome;
  const className = "absolute inset-0 z-10 pt-12";

  return (
    <>
      {isUp && import.meta.env.SSR ? (
        // Invisible until its script has put in this browser's mode and stations.
        <div className={cn(className, "invisible")} data-first-screen>
          <FirstScreenMarkup />
        </div>
      ) : null}
      {isUp && !import.meta.env.SSR ? (
        <div
          className={className}
          // React leaves content given as HTML alone until that text changes, so
          // the server's markup stays, with what the script changed in it.
          // oxlint-disable-next-line react/no-danger -- always empty
          dangerouslySetInnerHTML={{ __html: "" }}
          data-first-screen
          suppressHydrationWarning
        />
      ) : null}
      {/* Laid out while covered, so the app can take over focus and scroll. */}
      <div className={cn("flex min-h-0 flex-1 flex-col", isUp && "opacity-0")}>
        {children}
      </div>
    </>
  );
}
