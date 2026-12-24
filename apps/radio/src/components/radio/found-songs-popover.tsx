import { Popover, PopoverContent } from "@avoid.quest/ui";
import type { ReactNode, RefObject } from "react";

import { ignoreToastDismiss } from "@/lib/toast-layer";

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
  children = <FoundSongs />,
  onOpenChange,
  open,
}: FoundSongsPopoverProps) {
  return (
    <Popover onOpenChange={ignoreToastDismiss(onOpenChange)} open={open}>
      <PopoverContent
        align="end"
        anchor={anchor}
        className="flex max-h-[min(60vh,22rem)] w-96 max-w-[calc(100vw-24px)] flex-col overflow-hidden p-1.5"
        collisionPadding={12}
        finalFocus={anchor}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
