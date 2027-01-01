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
