/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@avoid.quest/ui";
import { MoreHorizontalIcon, Trash2Icon } from "lucide-react";
import { useRef, useState } from "react";

import type { Radio } from "@/lib/audio";
import {
  PLATFORM_SOURCE_DEFINITIONS,
  SPOTIFY_SOURCE_STYLE,
} from "@/lib/dj-library-sources";
import { laneChannelId } from "@/lib/node-graph/compile";
import { setTrackSearchPlatform } from "@/lib/node-graph/graph-edits";
import { commitNodeGraph, nodeStore } from "@/lib/node-graph/node-store";
import type { NodeStore } from "@/lib/node-graph/node-store";
import { TRACK_SEARCH_PROVIDERS } from "@/lib/node-graph/schema";
import type { GraphNode, TrackSearchPlatform } from "@/lib/node-graph/schema";
import { trackSubtitle } from "@/lib/node-graph/sources";
import { loadSearchSource } from "@/lib/node-source-loaders";

import { ExternalSearch } from "../dj/external-search";
import { IdentifySongItem } from "../identify-song-item";
import { InlineError } from "../inline-error";
import { platformSourceIcon } from "../platform-source-icon";
import { SongLine } from "../song-line";
import { StationRowSubtitle, StationRowText } from "../station-row";
import { INTERACTIVE, keepControlKeys } from "./module-frame";
import { useNodeActions } from "./node-actions";
import { NodeCompactStrip } from "./node-source-strip";
import {
  EmptySourceFrame,
  SOURCE_NODE_FRAME,
  SourceTransport,
  useSourceLane,
} from "./source-node-frame";
import type { SourceTransportProps } from "./source-node-frame";
import { beginSourceRequest } from "./use-node-radio-management";

/**
 * Track Node
 *
 * A YouTube, SoundCloud, Bandcamp or Spotify track, album or playlist, or a
 * Mixcloud show, as a source.
 * Empty, its body is the unified source search shared with DJ.
 * A pick or a pasted link loads through DJ's
 * track loader. A radio link hands off: the node becomes a Station. Filled,
 * it is a card like a Station's, with the album's place in its subtitle.
 */

type TrackData = Extract<GraphNode, { type: "platform" }>["data"];

/** "Search all": DJ's colour for searching every platform. */
const [SEARCH_ALL] = PLATFORM_SOURCE_DEFINITIONS;

/** The DJ colour and icon for what a Track or File plays. */
export function sourceChipOf(radio: Radio): {
  color: string;
  Icon: ReturnType<typeof platformSourceIcon>;
} {
  const platform = radio.platformMetadata?.platform;
  // Spotify has no library tile; its Tracks wear Spotify's colour.
  const definition =
    (platform === "spotify" ? SPOTIFY_SOURCE_STYLE : undefined) ??
    PLATFORM_SOURCE_DEFINITIONS.find(
      (entry) => entry.pendingPlatform === platform
    ) ??
    PLATFORM_SOURCE_DEFINITIONS.find(
      (entry) => entry.pendingPlatform === "static-audio"
    );
  return {
    color: definition?.color ?? SEARCH_ALL.color,
    Icon: platformSourceIcon(definition?.icon ?? "static-audio"),
  };
}

/** A filled Track or File: its tile, name and subtitle, menu, error, strip. */
export function TrackCard({
  radio,
  typeName,
  selected = false,
  error,
  onRemove,
  songPlace,
  ...transport
}: Omit<SourceTransportProps, "target"> & {
  radio: Radio;
  /** "Track" or "File", for its menu. */
  typeName: string;
  selected?: boolean;
  error: string | null;
  onRemove?: () => void;
  /** Where the songs of a long mix are asked for: its lane's channel. */
  songPlace?: string;
}) {
  const { embedded } = transport;
  const trigger = useRef<HTMLButtonElement>(null);
  const { color, Icon } = sourceChipOf(radio);
  const isLive = transport.isPlaying && !transport.isLoading;
  return (
    <div
      className={cn(
        !embedded && [
          SOURCE_NODE_FRAME,
          "border-border",
          isLive && "border-foreground/40",
          selected && "border-ring",
        ]
      )}
      data-radio-id={String(radio.id ?? radio.name)}
    >
      <div
        className={cn(
          "flex items-center gap-2 py-2.5 pr-1.5 pl-3",
          embedded && "px-0 pt-0"
        )}
      >
        <span
          className="border-border/70 flex size-10 shrink-0 items-center justify-center rounded-sm border"
          style={{ backgroundColor: `${color}1a` }}
        >
          <Icon aria-hidden="true" className="size-5" style={{ color }} />
        </span>
        <StationRowText title={radio.name}>
          <StationRowSubtitle>{trackSubtitle(radio)}</StationRowSubtitle>
        </StationRowText>
        {onRemove ? (
          // biome-ignore lint/a11y/noStaticElementInteractions: holds its controls' keys; each control is focusable itself
          // biome-ignore lint/a11y/noNoninteractiveElementInteractions: holds its controls' keys; each control is focusable itself
          <div
            className={cn("self-start", INTERACTIVE)}
            onKeyDown={keepControlKeys}
          >
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label={`Options for ${radio.name}`}
                    className="text-muted-foreground"
                    ref={trigger}
                    size="icon-sm"
                    variant="ghost"
                  />
                }
              >
                <MoreHorizontalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {songPlace ? (
                  <IdentifySongItem
                    opener={trigger}
                    place={songPlace}
                    radio={radio}
                  />
                ) : null}
                <DropdownMenuItem onClick={onRemove} variant="destructive">
                  <Trash2Icon />
                  Remove {typeName}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
      </div>
      {songPlace ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: holds its controls' keys; each control is focusable itself
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: holds its controls' keys; each control is focusable itself
        <div className={INTERACTIVE} onKeyDown={keepControlKeys}>
          <SongLine
            className={cn("mb-2", !embedded && "px-3")}
            place={songPlace}
            radio={radio}
          />
        </div>
      ) : null}
      <SourceTransport target={radio.name} {...transport} />
      {error?.trim() ? (
        <InlineError className={embedded ? "mt-2" : "mx-3 mb-3"}>
          {error}
        </InlineError>
      ) : null}
    </div>
  );
}

type TrackNodeBodyProps = Omit<SourceTransportProps, "target"> & {
  data: TrackData;
  embedded?: boolean;
  radios?: readonly Radio[];
  error: string | null;
  selected?: boolean;
  /** A search pick or pasted link, resolved by DJ's track loader. */
  onLoad: (radio: Radio) => void;
  /** A pasted radio stream link, which makes the Track a Station. */
  onStreamLink?: (url: string) => void;
  onSearchPlatformChange: (platform: TrackSearchPlatform | undefined) => void;
  onSearchChange?: () => () => boolean;
  onRemove?: () => void;
  songPlace?: string;
};

export function TrackNodeBody({
  data,
  embedded,
  radios,
  error,
  selected = false,
  onLoad,
  onStreamLink,
  onSearchPlatformChange,
  onSearchChange,
  onRemove,
  songPlace,
  ...transport
}: TrackNodeBodyProps) {
  const radio = data.radio as Radio | null;
  if (radio) {
    return (
      <TrackCard
        embedded={embedded}
        error={error}
        onRemove={onRemove}
        radio={radio}
        selected={selected}
        songPlace={songPlace}
        typeName="Track"
        {...transport}
      />
    );
  }
  return (
    <EmptySourceFrame
      className="w-84"
      embedded={embedded}
      onRemove={onRemove}
      removeLabel="Remove empty Track"
      selected={selected}
      title="Track"
    >
      <div className="flex flex-col gap-1">
        <div className="flex max-h-80 flex-col">
          <ExternalSearch
            initialPlatform={data.searchPlatform ?? "all"}
            mode="node"
            onLoad={onLoad}
            onOtherLink={onStreamLink}
            onPlatformChange={(platform) => {
              if (
                platform === "all" ||
                TRACK_SEARCH_PROVIDERS.includes(platform as TrackSearchPlatform)
              ) {
                onSearchPlatformChange(
                  platform === "all"
                    ? undefined
                    : (platform as TrackSearchPlatform)
                );
              }
            }}
            onSearchChange={onSearchChange}
            radios={radios}
          />
        </div>
        {error?.trim() ? <InlineError>{error}</InlineError> : null}
      </div>
    </EmptySourceFrame>
  );
}

/** The Track's controls, shared by the patch and inspector. */
export function TrackNodeContent({
  id,
  data,
  selected,
  showStrip = true,
  store = nodeStore,
}: {
  id: string;
  data: TrackData;
  selected?: boolean;
  showStrip?: boolean;
  store?: NodeStore;
}) {
  const actions = useNodeActions();
  const lane = useSourceLane(id);
  const [loadError, setLoadError] = useState<string | null>(null);
  const radio = data.radio as Radio | null;
  // The search stays open while a `yt:` pick resolves; a later pick, link
  // or platform, here or in the other view of this Track, supersedes it,
  // so only the latest request fills the Track or reports its error.
  const reportLoadFailure = (isCurrent: () => boolean) => (cause: unknown) => {
    if (isCurrent()) {
      setLoadError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const handleLoad = async (picked: Radio, isCurrent: () => boolean) => {
    setLoadError(null);
    const loaded = await loadSearchSource(picked, {
      isCurrent,
      knownRadios: actions.radios,
    });
    if (!isCurrent()) {
      return;
    }
    if ("error" in loaded) {
      setLoadError(loaded.error);
      return;
    }
    await actions.fillSource(id, loaded.radio, isCurrent);
  };
  // A radio stream hands off: the Track becomes a Station playing it.
  const handleStreamLink = async (url: string, isCurrent: () => boolean) => {
    setLoadError(null);
    const failure = await actions.fillStationFromUrl(id, url, isCurrent);
    if (isCurrent()) {
      setLoadError(failure);
    }
  };

  return (
    <TrackNodeBody
      data={data}
      embedded={!showStrip}
      error={radio ? lane.error : loadError}
      isLoading={lane.isLoading}
      isPlaying={lane.isPlaying}
      muted={data.muted}
      onLoad={(picked) => {
        const isCurrent = beginSourceRequest(id);
        handleLoad(picked, isCurrent).catch(reportLoadFailure(isCurrent));
      }}
      onRemove={() => actions.removeNode(id)}
      onSearchChange={() => beginSourceRequest(id)}
      onSearchPlatformChange={(platform) => {
        beginSourceRequest(id);
        commitNodeGraph(
          (graph) => setTrackSearchPlatform(graph, id, platform),
          store,
          "snapshot"
        );
      }}
      onStreamLink={(url) => {
        const isCurrent = beginSourceRequest(id);
        handleStreamLink(url, isCurrent).catch(reportLoadFailure(isCurrent));
      }}
      onToggleMute={lane.onToggleMute}
      onTogglePlayPause={lane.onTogglePlayPause}
      onVolumeChange={lane.onVolumeChange}
      onVolumeCommit={lane.onVolumeCommit}
      radios={actions.radios}
      selected={selected}
      songPlace={laneChannelId(id)}
      strip={
        radio && showStrip ? (
          <NodeCompactStrip
            muted={data.muted}
            nodeId={id}
            onInspect={() => actions.inspectNode(id)}
            strip={data.strip}
            target={radio.name}
          />
        ) : null
      }
      volume={data.volume}
    />
  );
}
