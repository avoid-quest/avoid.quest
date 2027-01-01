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
        className="flex max-h-(--found-songs-height) w-96 max-w-(--popover-width) flex-col overflow-hidden p-1.5"
        collisionPadding={12}
        finalFocus={anchor}
      >
        {children === undefined ? <FoundSongs /> : children}
      </PopoverContent>
    </Popover>
  );
}
