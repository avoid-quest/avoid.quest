/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
"use client";

import {
  Button,
  cn,
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@avoid.quest/ui";
import { CircleQuestionMarkIcon } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

import {
  getChangelogSeenAt,
  isChangelogEntryUnseen,
  markChangelogSeen,
  subscribeChangelogSeen,
} from "@/lib/changelog";
import type { ChangelogEntry, ChangelogSeenAt } from "@/lib/changelog";
import { ignoreToastDismiss } from "@/lib/toast-layer";

type ChangelogProps = {
  /** Newest first. */
  entries: readonly ChangelogEntry[];
  /** localStorage key remembering when this browser last opened the list. */
  storageKey: string;
  /** Small print under the list, such as the app version. */
  footer?: ReactNode;
  className?: string;
};

// Unknown on the server, so nothing renders as new before hydration.
const getServerSeenAt = (): ChangelogSeenAt => undefined;

function formatEntryDate(iso: string) {
  const date = new Date(iso);
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year:
      date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

/**
 * Icon button with a dot while there are changes this browser hasn't seen;
 * opening the list marks them seen.
 */
export function Changelog({
  entries,
  storageKey,
  footer,
  className,
}: ChangelogProps) {
  const seenAt = useSyncExternalStore(
    subscribeChangelogSeen,
    () => getChangelogSeenAt(storageKey),
    getServerSeenAt
  );
  const [isOpen, setIsOpen] = useState(false);
  const [isHintOpen, setIsHintOpen] = useState(false);
  // The mark from before this opening keeps new entries flagged while open.
  const [seenBeforeOpen, setSeenBeforeOpen] = useState<ChangelogSeenAt>();
  const hasUnseen = entries.some((entry) =>
    isChangelogEntryUnseen(entry, seenAt)
  );

  // A hover while the list is open would otherwise linger until it closes.
  const handleHintOpenChange = (open: boolean) => {
    setIsHintOpen(open && !isOpen);
  };

  const handleOpenChange = ignoreToastDismiss((open) => {
    setIsOpen(open);
    if (!open) {
      return;
    }
    setSeenBeforeOpen(seenAt);
    const [newest] = entries;
    if (newest && hasUnseen) {
      markChangelogSeen(storageKey, newest.date);
    }
  });

  return (
    <Popover onOpenChange={handleOpenChange} open={isOpen}>
      {/* The hint stays out of the way of the open list. */}
      <Tooltip onOpenChange={handleHintOpenChange} open={isHintOpen && !isOpen}>
        <PopoverTrigger
          render={
            <TooltipTrigger
              render={
                <Button
                  aria-label={hasUnseen ? "What's new (unread)" : "What's new"}
                  className={cn("relative", className)}
                  size="icon-sm"
                  variant="ghost"
                />
              }
            />
          }
        >
          <CircleQuestionMarkIcon className="size-3.5" />
          {hasUnseen ? (
            <span className="bg-primary absolute top-1 right-1 size-1.5 rounded-full" />
          ) : null}
        </PopoverTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          What&apos;s new
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-80 gap-0 overflow-hidden p-0">
        <PopoverHeader className="px-3 pt-2.5 pb-1">
          <PopoverTitle className="text-xs">What&apos;s new</PopoverTitle>
        </PopoverHeader>
        {entries.length > 0 ? (
          <ul className="max-h-80 overflow-y-auto px-3 pb-2">
            {entries.map((entry) => {
              // A browser that never caught up would flag every entry.
              const isNew =
                seenBeforeOpen !== null &&
                isChangelogEntryUnseen(entry, seenBeforeOpen);
              return (
                <li className="flex items-baseline gap-3 py-1" key={entry.id}>
                  <span className="min-w-0 flex-1 text-sm">
                    {isNew ? <span className="sr-only">New: </span> : null}
                    {entry.text}
                  </span>
                  <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
                    {isNew ? (
                      <span className="bg-primary size-1.5 rounded-full" />
                    ) : null}
                    <time dateTime={entry.date}>
                      {formatEntryDate(entry.date)}
                    </time>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground px-3 pb-2.5 text-sm">
            Nothing new yet.
          </p>
        )}
        {footer ? (
          <div className="text-muted-foreground border-t px-3 py-1.5 font-mono text-[10px]">
            {footer}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
