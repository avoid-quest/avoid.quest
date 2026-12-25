/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */

import { parseHttpUrl, pickImage } from "@avoid.quest/sources";
import {
  Button,
  buttonVariants,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  MediaArtwork,
  useIsMobile,
  usePictured,
} from "@avoid.quest/ui";
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  InfoIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import type { Radio } from "@/lib/audio";
import { isLiveRadioSource } from "@/lib/audio/playback/radio-source-kind";
import { useIsSlow } from "@/lib/hooks/use-is-slow";
import { sameText } from "@/lib/metadata/display";
import type { LiveStatus } from "@/lib/metadata/types";
import { stationKey } from "@/lib/stores/song-question-store";

import { GenreBadges } from "./genre-badges";
import { RadioLogo } from "./radio-logo";
import { formatLocation } from "./station-row";

type RadioNowPlayingProps = {
  radio: Radio;
  metadata?: LiveStatus | null;
  isLoading?: boolean;
  isBuffering?: boolean;
  /** Why it doesn't play, in a few words. */
  error?: string | null;
  /**
   * Adds a polite live region for this player. Off by default: Node and DJ
   * mount several players at once, so only a single deliberate region
   * (Single mode's `RadioNowPlayingAnnouncement`) should speak.
   */
  announce?: boolean;
  variant?: "featured" | "compact";
  className?: string;
};

/**
 * The pixels a picture needs in its place: 352 px wide on a desktop, 112 on phones and tablets, 64 in
 * a deck or a card, and 240 in Details.
 */
const PICTURE_WIDTHS = { card: 192, desktop: 704, details: 704, phone: 336 };

const pictureOf = (
  metadata: LiveStatus | null | undefined,
  place: keyof typeof PICTURE_WIDTHS
) => pickImage(metadata?.images, { width: PICTURE_WIDTHS[place] })?.url;

/** The show's picture, or the station's logo. */
function Artwork({
  className,
  metadata,
  place,
  radio,
}: Pick<RadioNowPlayingProps, "className" | "metadata" | "radio"> & {
  place: keyof typeof PICTURE_WIDTHS;
}) {
  return (
    <MediaArtwork
      alt={`${metadata?.title || radio.name} artwork`}
      className={className}
      fallback={
        <RadioLogo
          className="size-full rounded-[inherit] [&_svg]:size-1/3"
          logoUrl={radio.logoUrl}
          name={radio.name}
          size="lg"
        />
      }
      priority={place !== "card"}
      src={pictureOf(metadata, place)}
      title={radio.name}
    />
  );
}

function getIdentity(radio: Radio, metadata: LiveStatus | null | undefined) {
  const title = metadata?.title || metadata?.artist || radio.name;
  const hasNowPlaying = Boolean(metadata?.title || metadata?.artist);
  const artist =
    metadata?.title && !sameText(metadata.artist, metadata.title)
      ? metadata.artist
      : null;
  const location = formatLocation(radio.placeTitle, radio.countryTitle);
  // Of a past show, which no station says anything of, its own line.
  const about = isLiveRadioSource(radio) ? null : radio.description;
  const subtitle = artist || (hasNowPlaying ? null : location || about || null);
  return { hasNowPlaying, location, subtitle, title };
}

export function RadioNowPlayingDetailsButton({
  radio,
  metadata,
  className,
}: Pick<RadioNowPlayingProps, "radio" | "metadata" | "className">) {
  const identity = getIdentity(radio, metadata);
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Dialog onOpenChange={setIsOpen} open={isOpen}>
      <DialogTrigger
        render={
          <Button
            aria-label={`Details for ${identity.title}`}
            className={cn("text-muted-foreground", className)}
            size="icon-sm"
            title={`View details for ${identity.title}`}
            variant="ghost"
          />
        }
      >
        <InfoIcon aria-hidden="true" className="size-3.5" />
      </DialogTrigger>
      <NowPlayingDetails
        identity={identity}
        metadata={metadata}
        radio={radio}
      />
    </Dialog>
  );
}

export function RadioNowPlayingAnnouncement({
  radio,
  metadata,
}: Pick<RadioNowPlayingProps, "radio" | "metadata">) {
  const identity = getIdentity(radio, metadata);
  const message = [
    radio.name,
    identity.hasNowPlaying ? identity.title : null,
    identity.hasNowPlaying ? identity.subtitle : null,
  ]
    .filter(Boolean)
    .join(" — ");
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => setAnnouncement(message), [message]);
  return (
    <span aria-atomic="true" aria-live="polite" className="sr-only">
      {announcement}
    </span>
  );
}

type SourceNote = { readonly isTrouble: boolean; readonly text: string };

/** What a source says of itself: that it connects, or why it doesn't play. */
function useSourceNote({
  error,
  isBuffering,
  isLoading,
}: {
  error: string | null | undefined;
  isBuffering: boolean;
  isLoading: boolean;
}): SourceNote {
  const isSlow = useIsSlow(isLoading);
  if (error?.trim() && !isLoading) {
    return { isTrouble: true, text: error };
  }
  const connecting = isSlow ? "Connecting…" : "";
  const buffering = isBuffering ? "Buffering…" : "";
  return { isTrouble: false, text: isLoading ? connecting : buffering };
}

/** A small line that stands there anyway, with the note at its end, so that the note moves nothing. */
function NotedLine({
  children,
  className,
  isCentered,
  note,
}: {
  children: string | null;
  className?: string;
  isCentered: boolean;
  note: SourceNote | null;
}) {
  return (
    <div
      className={cn(
        "text-muted-foreground flex min-w-0 gap-2 text-xs",
        isCentered && "lg:justify-center",
        className
      )}
    >
      {children && !note?.isTrouble ? (
        <p
          className={cn(
            "min-w-0 truncate",
            note?.text && "shrink-[99]",
            // Room for the note on both sides, so that the name stays in the middle.
            note?.text && isCentered && "lg:max-w-[calc(100%-13rem)]"
          )}
          dir="auto"
          title={children}
        >
          {children}
        </p>
      ) : null}
      {note?.text ? (
        <span
          className={cn(
            "text-foreground min-w-0",
            // Why it doesn't play has to be read to its end.
            note.isTrouble ? "line-clamp-2" : "truncate",
            // Beside a name in the middle, which stays in the middle.
            isCentered &&
              !note.isTrouble &&
              "lg:w-0 lg:overflow-visible lg:whitespace-nowrap"
          )}
          role="status"
          title={note.text}
        >
          {note.text}
        </span>
      ) : null}
    </div>
  );
}

/** Another station shows at once. On the same one, the next show waits for its picture. */
export function RadioNowPlaying(props: RadioNowPlayingProps) {
  return <StationNowPlaying key={stationKey(props.radio)} {...props} />;
}

function StationNowPlaying({
  radio,
  metadata: newest = null,
  isLoading = false,
  isBuffering = false,
  announce = false,
  error,
  variant = "compact",
  className,
}: RadioNowPlayingProps) {
  const note = useSourceNote({ error, isBuffering, isLoading });
  const featured = variant === "featured";
  const isSmall = useIsMobile(1024);
  const player = isSmall ? "phone" : "desktop";
  const place = featured ? player : "card";
  const metadata = usePictured(newest, pictureOf(newest, place));
  const identity = getIdentity(radio, metadata);
  const { hasNowPlaying, subtitle, title } = identity;
  const Heading = featured ? "h2" : "h3";
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Dialog onOpenChange={setIsOpen} open={isOpen}>
      {announce ? (
        <RadioNowPlayingAnnouncement metadata={metadata} radio={radio} />
      ) : null}
      <section
        aria-label={`${radio.name} now playing`}
        className={cn("min-w-0", className)}
      >
        <div
          className={cn(
            "flex min-w-0 items-center gap-3",
            featured && "sm:gap-4 lg:flex-col lg:items-center lg:gap-6"
          )}
        >
          <div className="relative shrink-0">
            <DialogTrigger
              render={
                <button
                  aria-label={`Details for ${title}`}
                  className={cn(
                    "focus-visible:ring-ring/50 block shrink-0 rounded-md transition-opacity outline-none hover:opacity-90 focus-visible:ring-3",
                    featured && "rounded-xl lg:rounded-2xl"
                  )}
                  title={`View details for ${title}`}
                  type="button"
                />
              }
            >
              <Artwork
                className={
                  featured
                    ? "size-24 rounded-xl sm:size-28 lg:size-[clamp(15rem,36vh,22rem)] lg:rounded-2xl"
                    : "size-16 rounded-lg"
                }
                metadata={metadata}
                place={place}
                radio={radio}
              />
            </DialogTrigger>
          </div>
          <div
            // Room for all that a show can have, so that the next one moves nothing around it. Its own
            // lines are new ones each time.
            className={cn(
              "flex min-w-0 flex-1 flex-col justify-center",
              featured
                ? "h-24 sm:h-28 lg:h-41 lg:w-full lg:flex-none lg:text-center"
                : "h-20"
            )}
          >
            <div className="relative min-w-0" key={title}>
              {hasNowPlaying ? (
                <NotedLine
                  className={cn("mb-0.5", featured && "mb-1.5")}
                  isCentered={featured}
                  note={note}
                >
                  {radio.name}
                </NotedLine>
              ) : null}
              <Heading
                className={cn(
                  "min-w-0 text-sm leading-snug font-semibold",
                  featured &&
                    "text-lg leading-tight tracking-tight sm:text-xl lg:text-3xl"
                )}
              >
                {metadata?.itemUrl ? (
                  <a
                    className={cn(
                      "group hover:text-primary focus-visible:ring-ring/50 flex min-w-0 items-start gap-1 rounded-sm outline-none focus-visible:ring-3",
                      featured && "lg:justify-center"
                    )}
                    href={metadata.itemUrl}
                    rel="noopener noreferrer"
                    target="_blank"
                    title={title}
                  >
                    <span
                      className={
                        featured
                          ? "line-clamp-2 [overflow-wrap:anywhere]"
                          : "truncate"
                      }
                      dir="auto"
                    >
                      {title}
                    </span>
                    <ArrowUpRightIcon
                      aria-hidden="true"
                      className="text-muted-foreground group-hover:text-primary mt-0.5 size-3.5 shrink-0 transition-colors"
                    />
                  </a>
                ) : (
                  <span
                    className={
                      featured
                        ? "line-clamp-2 [overflow-wrap:anywhere]"
                        : "block truncate"
                    }
                    dir="auto"
                    title={title}
                  >
                    {title}
                  </span>
                )}
              </Heading>
              {subtitle || !hasNowPlaying ? (
                <NotedLine
                  className={cn(
                    "mt-0.5",
                    featured && "mt-2 text-sm lg:text-base",
                    // Without a line of its own, the note hangs below the name. Two lines of trouble would
                    // hang out of a deck's card, and beside its cover there is room for them.
                    !subtitle &&
                      (featured || !note.isTrouble) &&
                      "absolute inset-x-0 top-full mt-1 text-xs lg:text-xs"
                  )}
                  isCentered={featured}
                  note={hasNowPlaying ? null : note}
                >
                  {subtitle ?? null}
                </NotedLine>
              ) : null}
              <GenreBadges
                className={cn(
                  "mt-1.5",
                  // On a phone its row in the list has them.
                  featured && "mt-3 max-lg:hidden lg:justify-center"
                )}
                genre={metadata?.genre}
                limit={featured ? 3 : 1}
              />
            </div>
          </div>
        </div>
      </section>
      <NowPlayingDetails
        identity={identity}
        metadata={metadata}
        radio={radio}
      />
    </Dialog>
  );
}

function StationInformation({
  radio,
  hasNowPlaying,
  location,
}: Pick<RadioNowPlayingProps, "radio"> & {
  hasNowPlaying: boolean;
  location: string;
}) {
  const description = radio.description?.trim();
  const websiteUrl = parseHttpUrl(radio.websiteUrl ?? "")?.href;
  if (!(description || websiteUrl || (hasNowPlaying && location))) {
    return null;
  }

  return (
    <section className="border-border-subtle space-y-3 border-t pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="text-sm font-medium">
            {hasNowPlaying || !isLiveRadioSource(radio)
              ? radio.name
              : "About the station"}
          </h3>
          {hasNowPlaying && location ? (
            <p className="text-muted-foreground text-xs">{location}</p>
          ) : null}
        </div>
        {websiteUrl ? (
          <a
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex items-center gap-1 rounded-sm text-xs underline underline-offset-4 outline-none focus-visible:ring-3"
            href={websiteUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {isLiveRadioSource(radio) ? "Station website" : "Open source page"}
            <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
          </a>
        ) : null}
      </div>
      {description ? (
        <p
          className="text-muted-foreground text-sm leading-relaxed break-words whitespace-pre-line"
          dir="auto"
        >
          {description}
        </p>
      ) : null}
    </section>
  );
}

type NowPlayingDetailsProps = Pick<
  RadioNowPlayingProps,
  "radio" | "metadata"
> & { identity: ReturnType<typeof getIdentity> };

/** Every row has one, so what is in it is made only once somebody opens it. */
function NowPlayingDetails(props: NowPlayingDetailsProps) {
  return (
    <DialogContent
      className="flex flex-col gap-0 overflow-hidden p-0"
      size="3xl"
      showCloseButton={false}
    >
      <NowPlayingDetailsContent {...props} />
    </DialogContent>
  );
}

function NowPlayingDetailsContent({
  radio,
  metadata,
  identity: { title, subtitle, hasNowPlaying, location },
}: NowPlayingDetailsProps) {
  const description = metadata?.description?.trim();
  const stationDescription = radio.description?.trim();
  const hasSeparateDescription = Boolean(
    description && description !== stationDescription
  );
  const stationLabel = isLiveRadioSource(radio) ? "Station details" : "Details";
  const aboutLabel = hasNowPlaying ? "Show & station" : stationLabel;
  const streamInfo = [
    ["Stream", radio.streamUrl],
    ["Format", radio.streamFormat?.toUpperCase()],
    ["Bitrate", metadata?.bitrate ? `${metadata.bitrate} kbps` : null],
    ["Station name", metadata?.channelName],
    ["Metadata source", metadata?.metadataSource],
    ["Channel URL", metadata?.channelUrl],
    [
      "Last checked",
      metadata ? new Date(metadata.sampledAt).toLocaleString() : null,
    ],
  ].filter(([, value]) => value);

  return (
    <>
      <div className="border-border-subtle flex shrink-0 items-center justify-between border-b px-5 py-3 sm:px-8">
        <DialogDescription className="text-xs font-medium">
          {aboutLabel}
        </DialogDescription>
        <DialogClose
          render={
            <Button
              aria-label="Close"
              className="text-muted-foreground"
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <XIcon aria-hidden="true" className="size-4" />
        </DialogClose>
      </div>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-5 sm:space-y-8 sm:p-8">
        <div className="grid min-w-0 items-center gap-6 md:grid-cols-[15rem_minmax(0,1fr)] md:gap-8">
          <Artwork
            className="mx-auto size-56 max-w-full rounded-xl md:size-60"
            metadata={metadata}
            place="details"
            radio={radio}
          />
          <div className="min-w-0 space-y-5 text-center md:text-left">
            <div className="space-y-2">
              {hasNowPlaying ? (
                <p className="text-muted-foreground text-xs">{radio.name}</p>
              ) : null}
              <DialogTitle
                className="text-2xl leading-tight tracking-tight break-words sm:text-3xl"
                dir="auto"
              >
                {title}
              </DialogTitle>
              {subtitle ? (
                <p
                  className="text-muted-foreground text-base break-words"
                  dir="auto"
                >
                  {subtitle}
                </p>
              ) : null}
            </div>
            {metadata?.album ? (
              <dl className="space-y-1 text-sm">
                <dt className="text-muted-foreground text-xs">
                  Album / series
                </dt>
                <dd className="break-words">{metadata.album}</dd>
              </dl>
            ) : null}
            <GenreBadges
              className="justify-center md:justify-start"
              genre={metadata?.genre}
            />
            {metadata?.itemUrl ? (
              <a
                className={buttonVariants({ size: "sm", variant: "outline" })}
                href={metadata.itemUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                Open source page
                <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
              </a>
            ) : null}
          </div>
        </div>
        {hasSeparateDescription ? (
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Description</h3>
            <p
              className="text-muted-foreground text-sm leading-relaxed break-words whitespace-pre-line"
              dir="auto"
            >
              {description}
            </p>
          </section>
        ) : null}
        <StationInformation
          hasNowPlaying={hasNowPlaying}
          location={location}
          radio={radio}
        />
        <details className="group border-border-subtle border-t pt-5">
          <summary className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex cursor-pointer list-none items-center justify-between gap-3 rounded-sm text-xs outline-none focus-visible:ring-3 [&::-webkit-details-marker]:hidden">
            Stream information
            <ChevronDownIcon
              aria-hidden="true"
              className="size-4 transition-transform group-open:rotate-180"
            />
          </summary>
          <dl className="mt-4 space-y-3 text-xs">
            {streamInfo.map(([label, value]) => (
              <div
                className="grid gap-1 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4"
                key={label}
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 leading-relaxed [overflow-wrap:anywhere] break-words">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    </>
  );
}
