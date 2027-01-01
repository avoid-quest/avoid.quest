import { Popover, PopoverContent } from "@avoid.quest/ui";
import type { ReactNode, RefObject } from "react";

import { FoundSongs } from "./found-songs";

export type FoundSongsPopoverProps = {
  /** What it opens at. */
  anchor: RefObject<HTMLElement | null>;
  /** The list, where a song can do more than be copied. */
  children?: ReactNode;
  onOpenChange: (open: boolean) => void;
  open: boolean;
};

export function FoundSongsPopover({
  anchor,
  children,
  onOpenChange,
  open,
}: FoundSongsPopoverProps) {
  return (
    <Popover onOpenChange={onOpenChange} open={open}>
      <PopoverContent
        align="end"
        anchor={anchor}
        className="max-h-(--found-songs-height) w-96 max-w-(--popover-width) overflow-hidden"
        collisionPadding={12}
        finalFocus={anchor}
        flush
      >
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-1.5">
          {children === undefined ? <FoundSongs /> : children}
        </div>
      </PopoverContent>
    </Popover>
  );
}
