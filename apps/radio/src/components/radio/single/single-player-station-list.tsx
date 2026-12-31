/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */

import { cn, ScrollArea } from "@avoid.quest/ui";
import { AudioLinesIcon } from "lucide-react";
import { useState } from "react";

import type { Radio } from "@/lib/audio";
import { useHasEnteredViewport } from "@/lib/hooks/use-has-entered-viewport";
import { useRadioMetadata } from "@/lib/hooks/use-radio-metadata";
import { isSessionRadio } from "@/lib/hooks/use-session-radios";

import { EmptyHint } from "../empty-hint";
import { RadioItemActions } from "../radio-item-actions";
import { RadioDetails } from "../radio-now-playing";
import { StationPicture, useRowShow } from "../station-picture";
import {
  stationLine,
  StationRowSubtitle,
  StationRowText,
  stationRowButtonClassName,
  stationRowClassName,
} from "../station-row";

function StationRow({
  radio,
  isCurrent,
  isPlaying,
  onSelect,
  onTogglePlayPause,
  onEdit,
  onDelete,
  onSave,
  onToggle,
  soundId,
}: {
  radio: Radio;
  isCurrent: boolean;
  isPlaying: boolean;
  onSelect: (radio: Radio) => void;
  onTogglePlayPause: () => void;
  onEdit: (radio: Radio) => void;
  onDelete: (radio: Radio) => void;
  onSave: (radio: Radio) => void;
  onToggle: (radio: Radio, enabled: boolean) => void;
  /** The current station's sound, or `null` while none plays. */
  soundId: string | null;
}) {
  const isSession = isSessionRadio(radio);
  const [isOpen, setIsOpen] = useState(false);
  const { elementRef, hasEnteredViewport, isVisible } =
    useHasEnteredViewport<HTMLDivElement>();
  const { metadata, picture } = useRowShow(
    useRadioMetadata({
      enabled: hasEnteredViewport,
      poll: false,
      radio,
      visible: isVisible,
    }).metadata
  );
  const handleSelect = () => {
    if (isCurrent) {
      onTogglePlayPause();
    } else {
      onSelect(radio);
    }
  };

  return (
    <div
      className={cn(
        stationRowClassName,
        "[contain-intrinsic-size:auto_40px] [content-visibility:auto] focus-within:[content-visibility:visible]",
        isCurrent && "bg-muted/40",
        isSession && "border-l-session/40 border-l-2"
      )}
      ref={elementRef}
    >
      <button
        aria-current={isCurrent ? "true" : undefined}
        className={stationRowButtonClassName}
        data-station={radio.id}
        onClick={handleSelect}
        type="button"
      >
        <StationPicture picture={picture} radio={radio} />
        <StationRowText
          indicator={
            isCurrent && isPlaying ? (
              <AudioLinesIcon
                aria-label="Playing"
                className="size-3.5 shrink-0"
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An inline drawing, in the colour of the text.
                role="img"
              />
            ) : null
          }
          isCurrent={isCurrent}
          title={radio.name}
        >
          <StationRowSubtitle>
            {stationLine(radio, metadata)}
          </StationRowSubtitle>
        </StationRowText>
      </button>
      <div
        className={cn(
          "shrink-0",
          !isSession &&
            "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100 [@media(pointer:coarse)]:opacity-60"
        )}
      >
        <RadioItemActions
          hasSongList={isCurrent}
          onDelete={onDelete}
          onDetails={() => setIsOpen(true)}
          onEdit={onEdit}
          onSave={onSave}
          onToggle={onToggle}
          radio={radio}
          song={isCurrent ? { place: "single", soundId } : undefined}
        />
      </div>
      <RadioDetails
        metadata={metadata}
        onOpenChange={setIsOpen}
        open={isOpen}
        radio={radio}
      />
    </div>
  );
}

export function StationList({
  radios,
  sessionRadios,
  currentRadioId,
  isPlaying,
  onSelect,
  onTogglePlayPause,
  onEdit,
  onDelete,
  onSave,
  onToggle,
  searchBar,
  soundId,
}: {
  radios: Radio[] | undefined;
  sessionRadios: Radio[];
  currentRadioId: string | number | undefined;
  isPlaying: boolean;
  onSelect: (radio: Radio) => void;
  onTogglePlayPause: () => void;
  onEdit: (radio: Radio) => void;
  onDelete: (radio: Radio) => void;
  onSave: (radio: Radio) => void;
  onToggle: (radio: Radio, enabled: boolean) => void;
  searchBar: React.ReactNode;
  soundId: string | null;
}) {
  const allRadios = [
    ...sessionRadios,
    ...(radios ?? []).filter(
      (r) => !sessionRadios.some((sr) => sr.id === r.id)
    ),
  ];

  return (
    <div className="border-border-subtle flex min-h-0 w-full min-w-0 flex-1 flex-col lg:w-80 lg:flex-none lg:border-r xl:w-96">
      <div className="px-3 py-2">{searchBar}</div>

      <ScrollArea className="min-h-0 min-w-0 flex-1 overflow-x-hidden">
        {allRadios.length > 0 ? (
          <div className="flex w-0 min-w-full flex-col gap-1 px-1.5 pb-1.5">
            {allRadios.map((radio) => (
              <StationRow
                isCurrent={currentRadioId === radio.id}
                isPlaying={isPlaying}
                key={radio.id}
                onDelete={onDelete}
                onEdit={onEdit}
                onSave={onSave}
                onSelect={onSelect}
                onToggle={onToggle}
                onTogglePlayPause={onTogglePlayPause}
                radio={radio}
                soundId={soundId}
              />
            ))}
          </div>
        ) : (
          <EmptyHint className="py-10">Search to add a station</EmptyHint>
        )}
      </ScrollArea>
    </div>
  );
}
