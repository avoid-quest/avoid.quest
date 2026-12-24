// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@avoid.quest/ui";
import { SearchIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ComponentProps } from "react";

import type { Radio } from "@/lib/audio";
import { openVersion } from "@/lib/found-songs/find-versions";
import { useFoundSongs } from "@/lib/hooks/use-found-songs";
import { loadSearchSource } from "@/lib/node-source-loaders";
import { shouldIgnoreToastDismiss } from "@/lib/toast-layer";

import { ExternalSearch } from "../dj/external-search";
import { FoundSongs } from "../found-songs";
import { InlineError } from "../inline-error";
import { SongVersions } from "../song-versions";

export function SourceSearchPopover({
  radios,
  onLoad,
}: {
  radios: Radio[];
  onLoad: (radio: Radio, options?: { isPaused?: boolean }) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const hasFoundSongs = useFoundSongs().length > 0;
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    []
  );
  const invalidate = () => {
    generation.current += 1;
    const { current } = generation;
    setError(null);
    return () => current === generation.current;
  };
  const handleOpenChange = (
    nextOpen: boolean,
    eventDetails?: Parameters<
      NonNullable<ComponentProps<typeof Popover>["onOpenChange"]>
    >[1]
  ) => {
    if (shouldIgnoreToastDismiss(nextOpen, eventDetails)) {
      return;
    }
    invalidate();
    setOpen(nextOpen);
  };
  const load = async (radio: Radio, options?: { isPaused?: boolean }) => {
    const isCurrent = invalidate();
    try {
      const prepared = await loadSearchSource(radio, {
        isCurrent,
        knownRadios: radios,
      });
      if (!isCurrent()) {
        return;
      }
      if ("error" in prepared) {
        setError(prepared.error);
        return;
      }
      await onLoad(prepared.radio, options);
      if (isCurrent()) {
        handleOpenChange(false);
      }
    } catch (cause: unknown) {
      if (isCurrent()) {
        setError(
          cause instanceof Error ? cause.message : "Couldn’t add this source"
        );
      }
    }
  };
  return (
    <Popover onOpenChange={handleOpenChange} open={open}>
      <PopoverTrigger
        render={
          <Button
            className="text-muted-foreground max-w-md min-w-0 flex-1 justify-start"
            size="sm"
            variant="outline"
          />
        }
      >
        <SearchIcon className="size-3.5" />
        Search sources
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-[min(70vh,24rem)] w-96 max-w-[calc(100vw-24px)] flex-col overflow-hidden"
      >
        <ExternalSearch
          mode="node"
          onLoad={(radio) => load(radio)}
          onSearchChange={invalidate}
          radios={radios}
        >
          {hasFoundSongs ? (
            <>
              <h3 className="text-muted-foreground px-2.5 text-xs">
                Found songs
              </h3>
              <FoundSongs
                versions={(song) => (
                  <SongVersions
                    onLoad={async ({ url }, signal) => {
                      const isCurrent = invalidate();
                      const opened = await openVersion(url, signal);
                      if (opened && !signal.aborted && isCurrent()) {
                        await load(opened.radio, { isPaused: true });
                      }
                      return opened ? "loaded" : "refused";
                    }}
                    song={song}
                  />
                )}
              />
            </>
          ) : null}
        </ExternalSearch>
        {error ? <InlineError>{error}</InlineError> : null}
      </PopoverContent>
    </Popover>
  );
}
