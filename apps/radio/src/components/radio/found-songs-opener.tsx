// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { DropdownMenuItem } from "@avoid.quest/ui";
import { ListMusicIcon } from "lucide-react";
import { Suspense, useState } from "react";

import { LazyBoundary, lazyWithRetry } from "@/components/lazy-recovery";
import { useFoundSongs } from "@/lib/hooks/use-found-songs";

import type { FoundSongsPopoverProps } from "./found-songs-popover";

const FoundSongsPopover = lazyWithRetry(() =>
  import("./found-songs-popover").then((module) => ({
    default: module.FoundSongsPopover,
  }))
);

/**
 * The kept songs in place, for those who don't mix. Loads the first time somebody opens it: open it in
 * a transition, which is pending until it is there, and show that where the press was.
 */
export function FoundSongsPanel(props: FoundSongsPopoverProps) {
  const [isNeeded, setIsNeeded] = useState(false);
  if (props.open && !isNeeded) {
    setIsNeeded(true);
  }
  return (
    <LazyBoundary label="found songs" variant="icon">
      <Suspense fallback={null}>
        {isNeeded ? <FoundSongsPopover {...props} /> : null}
      </Suspense>
    </LazyBoundary>
  );
}

/** The entry of a "…" menu that opens them, once there is one. */
export function FoundSongsItem({ onOpen }: { onOpen: () => void }) {
  const handleClick = (event: React.MouseEvent) => {
    event.stopPropagation();
    onOpen();
  };
  return useFoundSongs().length > 0 ? (
    <DropdownMenuItem onClick={handleClick}>
      <ListMusicIcon />
      Found songs
    </DropdownMenuItem>
  ) : null;
}
