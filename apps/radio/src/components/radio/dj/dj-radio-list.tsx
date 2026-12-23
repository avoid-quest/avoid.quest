// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import {
  cn,
  ScrollArea,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@avoid.quest/ui";
import { useState } from "react";

import type { Radio } from "@/lib/audio";
import { getDjDeckModule } from "@/lib/dj-deck";
import {
  getPlatformFromPlaceholderItem,
  getPlatformSourceColor,
  getPlatformSourceDefinition,
  isPlatformPlaceholderItem,
  PLATFORM_ITEMS,
} from "@/lib/dj-library-sources";
import { useHasEnteredViewport } from "@/lib/hooks/use-has-entered-viewport";
import { useRadioMetadata } from "@/lib/hooks/use-radio-metadata";
import {
  isSessionRadio,
  useSessionRadios,
} from "@/lib/hooks/use-session-radios";
import { showArrivalOn } from "@/lib/stores/deck-arrival-store";
import {
  getPlaybackChannelRuntime,
  usePlaybackChannelRuntimeView,
} from "@/lib/stores/playback-runtime-store";

import { EmptyHint } from "../empty-hint";
import { FoundSongs } from "../found-songs";
import { platformSourceIcon } from "../platform-source-icon";
import { RadioListItemMetadata } from "../radio-list-item-metadata";
import { RadioLogo } from "../radio-logo";
import { SongVersions } from "../song-versions";
import {
  StationRowSubtitle,
  StationRowText,
  stationFallbackSubtitle,
  stationRowButtonOnlyClassName,
} from "../station-row";
import { ExternalSearch } from "./external-search";

type DeckId = "deck-a" | "deck-b";

function isPlatformItem(radio: Radio): boolean {
  return isPlatformPlaceholderItem(radio);
}

function PlatformIcon({ radio }: { radio: Radio }) {
  const platform = getPlatformFromPlaceholderItem(radio);
  const color = getPlatformSourceColor(platform);
  const Icon = platformSourceIcon(
    getPlatformSourceDefinition(radio)?.icon ?? "youtube"
  );
  return <Icon className="size-5" style={{ color }} />;
}

function PlatformTile({ radio }: { radio: Radio }) {
  const platformColor = getPlatformSourceColor(
    getPlatformFromPlaceholderItem(radio)
  );
  return (
    <div
      className="border-border/70 flex size-10 shrink-0 items-center justify-center rounded-sm border"
      style={{ backgroundColor: `${platformColor}1a` }}
    >
      <PlatformIcon radio={radio} />
    </div>
  );
}

function loadIntoDeck(deckId: DeckId, radio: Radio): Promise<unknown> {
  return getDjDeckModule()
    .deck(deckId)
    .load({ radio, type: "library" })
    .catch((error) => {
      console.error("[dj] Failed to load source:", error);
    });
}

const isBusy = ({
  isLoading,
  isPlaying,
}: {
  isLoading: boolean;
  isPlaying: boolean;
}) => isPlaying || isLoading;

/** The kept songs, for a deck that doesn't play: a song never takes the place of what is heard. */
function DeckFoundSongs({ deckId }: { deckId: DeckId }) {
  const isDeckBusy = isBusy(usePlaybackChannelRuntimeView(deckId));
  const handleLoad = async (radio: Radio) => {
    if (!isBusy(getPlaybackChannelRuntime(deckId))) {
      await getDjDeckModule()
        .deck(deckId)
        .load({ autoPlay: false, radio, type: "track" });
    }
  };
  return (
    <FoundSongs
      versions={(song) => (
        <SongVersions
          blocked={isDeckBusy ? "This deck is playing. Pause it first." : null}
          onArriving={showArrivalOn(deckId)}
          onLoad={handleLoad}
          song={song}
        />
      )}
    />
  );
}

function SourceRow({ radio, deckId }: { radio: Radio; deckId: DeckId }) {
  const handleLoad = () => loadIntoDeck(deckId, radio);

  return (
    <button
      className={stationRowButtonOnlyClassName}
      onClick={handleLoad}
      type="button"
    >
      <PlatformTile radio={radio} />
      <StationRowText title={radio.name}>
        <StationRowSubtitle>{radio.description}</StationRowSubtitle>
      </StationRowText>
    </button>
  );
}

function StationRow({
  radio,
  deckId,
  showSessionMarker,
  isActive,
}: {
  radio: Radio;
  deckId: DeckId;
  showSessionMarker: boolean;
  /** The row Enter in the search field loads. */
  isActive: boolean;
}) {
  const { elementRef, hasEnteredViewport } =
    useHasEnteredViewport<HTMLButtonElement>();
  const { metadata } = useRadioMetadata({
    enabled: hasEnteredViewport,
    poll: false,
    radio,
  });
  const handleLoad = () => loadIntoDeck(deckId, radio);

  return (
    <button
      className={cn(
        stationRowButtonOnlyClassName,
        isActive && "bg-muted/40",
        showSessionMarker &&
          isSessionRadio(radio) &&
          "border-l-session/40 border-l-2"
      )}
      onClick={handleLoad}
      ref={elementRef}
      type="button"
    >
      <RadioLogo
        decorative
        logoUrl={radio.logoUrl}
        name={radio.name}
        size="md"
      />
      <StationRowText title={radio.name}>
        <RadioListItemMetadata
          fallback={
            <StationRowSubtitle>
              {stationFallbackSubtitle(radio)}
            </StationRowSubtitle>
          }
          metadata={metadata}
          radio={radio}
        />
      </StationRowText>
    </button>
  );
}

function RowList({
  emptyLabel,
  items,
  deckId,
  isSearch = false,
}: {
  emptyLabel: string;
  items: Radio[];
  deckId: DeckId;
  /** Search results are marked by the search itself, not the session rule. */
  isSearch?: boolean;
}) {
  if (items.length === 0) {
    return <EmptyHint>{emptyLabel}</EmptyHint>;
  }

  return (
    <ScrollArea className="min-h-0 min-w-0 flex-1 overflow-x-hidden">
      <div className="flex w-0 min-w-full flex-col gap-1">
        {items.map((radio, index) =>
          isPlatformItem(radio) ? (
            <SourceRow
              deckId={deckId}
              key={radio.id ?? radio.streamUrl}
              radio={radio}
            />
          ) : (
            <StationRow
              deckId={deckId}
              isActive={isSearch && index === 0}
              key={radio.id ?? radio.streamUrl}
              radio={radio}
              showSessionMarker={!isSearch}
            />
          )
        )}
      </div>
    </ScrollArea>
  );
}

export function DjRadioList({
  radios,
  deckId,
}: {
  radios: Radio[];
  deckId: DeckId;
}) {
  const [activeTab, setActiveTab] = useState("stations");
  const sessionRadios = useSessionRadios((state) => state.radios);
  const allRadios = [
    ...sessionRadios,
    ...radios.filter(
      (radio) =>
        !sessionRadios.some((sessionRadio) => sessionRadio.id === radio.id)
    ),
  ];

  return (
    <ExternalSearch
      onArriving={showArrivalOn(deckId)}
      onLoad={async (radio) => {
        await loadIntoDeck(deckId, radio);
      }}
      radios={allRadios}
    >
      <Tabs
        className="flex min-h-0 flex-1 flex-col"
        onValueChange={setActiveTab}
        value={activeTab}
      >
        <TabsList className="mb-2 w-full shrink-0">
          <TabsTrigger className="text-xs" value="stations">
            Stations
          </TabsTrigger>
          <TabsTrigger className="text-xs" value="songs">
            Found songs
          </TabsTrigger>
          <TabsTrigger className="text-xs" value="sources">
            Other sources
          </TabsTrigger>
        </TabsList>
        <TabsContent
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
          tabIndex={-1}
          value="stations"
        >
          <RowList
            deckId={deckId}
            emptyLabel="Search to find a station"
            items={allRadios}
          />
        </TabsContent>
        <TabsContent
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
          tabIndex={-1}
          value="songs"
        >
          <DeckFoundSongs deckId={deckId} />
        </TabsContent>
        <TabsContent
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
          tabIndex={-1}
          value="sources"
        >
          <RowList
            deckId={deckId}
            emptyLabel="No sources available"
            items={PLATFORM_ITEMS}
          />
        </TabsContent>
      </Tabs>
    </ExternalSearch>
  );
}
