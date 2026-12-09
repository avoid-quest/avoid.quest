/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import {
  Button,
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@avoid.quest/ui";
import { CircleQuestionMarkIcon } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  type ChangelogEntry,
  type ChangelogSeenAt,
  getChangelogSeenAt,
  isChangelogEntryUnseen,
  markChangelogSeen,
  subscribeChangelogSeen,
} from "@/lib/changelog";
import { CHANGELOG_STORAGE_KEY } from "@/lib/const";
import { useSettings } from "@/lib/hooks/use-settings";
import { ignoreToastDismiss } from "@/lib/toast-layer";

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
export function WhatsNew() {
  const { data: settings } = useSettings();
  const storageKey = CHANGELOG_STORAGE_KEY;
  const footer = `v${__APP_VERSION__}`;
  const seenAt = useSyncExternalStore(
    subscribeChangelogSeen,
    () => getChangelogSeenAt(storageKey),
    getServerSeenAt
  );
  const [entries, setEntries] = useState<readonly ChangelogEntry[] | null>(
    null
  );
  const [loadError, setLoadError] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isHintOpen, setIsHintOpen] = useState(false);
  const [seenBeforeOpen, setSeenBeforeOpen] = useState<ChangelogSeenAt>();
  // Only the newest date ships with the trigger. Full entry text loads on intent.
  const newestDate = __CHANGELOG_NEWEST_DATE__;
  const hasUnseen = Boolean(
    settings &&
      newestDate &&
      isChangelogEntryUnseen(
        { date: newestDate, id: "latest", text: "" },
        seenAt
      )
  );
  const loadEntries = () => {
    if (entries) {
      return;
    }
    setLoadError(false);
    import("virtual:changelog")
      .then((module) => setEntries(module.default))
      .catch(() => setLoadError(true));
  };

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
    loadEntries();
  });

  useEffect(() => {
    if (isOpen && entries && newestDate && hasUnseen) {
      markChangelogSeen(storageKey, newestDate);
    }
  }, [entries, isOpen, hasUnseen]);

  if (!settings) {
    return <Skeleton className="size-7" />;
  }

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
                  className="relative"
                  onFocus={loadEntries}
                  onPointerEnter={loadEntries}
                  size="icon-sm"
                  variant="ghost"
                />
              }
            />
          }
        >
          <CircleQuestionMarkIcon className="size-3.5" />
          {hasUnseen ? (
            <span className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
          ) : null}
        </PopoverTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          What's new
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-80 gap-0 overflow-hidden p-0">
        <PopoverHeader className="px-3 pt-2.5 pb-1">
          <PopoverTitle className="text-xs">What&apos;s new</PopoverTitle>
        </PopoverHeader>
        {entries === null ? (
          <p
            className="min-h-24 px-3 pb-2.5 text-muted-foreground text-sm"
            role="status"
          >
            {loadError
              ? "Couldn't load changes. Open again to retry."
              : "Loading changes…"}
          </p>
        ) : null}
        {entries && entries.length > 0 ? (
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
                  <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs tabular-nums">
                    {isNew ? (
                      <span className="size-1.5 rounded-full bg-primary" />
                    ) : null}
                    <time dateTime={entry.date}>
                      {formatEntryDate(entry.date)}
                    </time>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
        {entries?.length === 0 ? (
          <p className="px-3 pb-2.5 text-muted-foreground text-sm">
            Nothing new yet.
          </p>
        ) : null}
        {footer ? (
          <div className="border-t px-3 py-1.5 font-mono text-[10px] text-muted-foreground">
            {footer}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
