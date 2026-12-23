/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@avoid.quest/ui";
import {
  BookmarkPlusIcon,
  CopyIcon,
  ExternalLinkIcon,
  MoreHorizontalIcon,
  PencilIcon,
  ToggleLeftIcon,
  ToggleRightIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import { updateRadio } from "@/lib/hooks/use-radios";
import { isSessionRadio } from "@/lib/hooks/use-session-radios";

import { FoundSongsItem, FoundSongsPanel } from "./found-songs-opener";
import { IdentifySongItem } from "./identify-song-item";
import type { SongPlace } from "./identify-song-item";

/** Shared by every station menu so the copy action and its toast read the same. */
export async function copyStreamUrl(radio: Radio) {
  try {
    await navigator.clipboard.writeText(radio.streamUrl);
    toast.success("Stream URL copied");
  } catch {
    toast.error("Couldn't copy stream URL");
  }
}

export function openStationWebsite(radio: Radio) {
  if (radio.websiteUrl?.trim()) {
    window.open(radio.websiteUrl, "_blank", "noopener,noreferrer");
  }
}

type RadioItemActionsProps = {
  radio: Radio;
  onEdit?: (radio: Radio) => void;
  onDelete?: (radio: Radio) => void;
  onToggle?: (radio: Radio, enabled: boolean) => void;
  onSave?: (radio: Radio) => void;
  onRemoveNode?: () => void;
  disabled?: boolean;
  /** Whether the kept songs open here, where no deck lists them. */
  hasSongList?: boolean;
  /** Where the station plays, to ask which song it is. */
  song?: SongPlace;
};

export function RadioItemActions({
  radio,
  onEdit,
  onDelete,
  onToggle,
  onSave,
  onRemoveNode,
  disabled = false,
  hasSongList = false,
  song,
}: RadioItemActionsProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isListOpen, setIsListOpen] = useState(false);
  const isSession = isSessionRadio(radio);

  const handleToggle = (event: React.MouseEvent) => {
    event.stopPropagation();
    if (!radio.id) {
      return;
    }
    if (!onToggle) {
      return;
    }

    setIsUpdating(true);
    try {
      const newEnabled = !radio.enabled;
      const id = String(radio.id);
      updateRadio(id, { enabled: newEnabled });
      onToggle(radio, newEnabled);
      toast.success(
        newEnabled ? `Showing "${radio.name}"` : `Hid "${radio.name}"`,
        {
          action: {
            label: "Undo",
            onClick: () => {
              updateRadio(id, { enabled: !newEnabled });
              onToggle(radio, !newEnabled);
            },
          },
        }
      );
    } catch {
      toast.error("Couldn't update station");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDelete = (event: React.MouseEvent) => {
    event.stopPropagation();
    onDelete?.(radio);
  };

  const handleEdit = (event: React.MouseEvent) => {
    event.stopPropagation();
    onEdit?.(radio);
  };

  const handleSave = (event: React.MouseEvent) => {
    event.stopPropagation();
    onSave?.(radio);
  };

  const handleCopyStreamLink = (event: React.MouseEvent) => {
    event.stopPropagation();
    copyStreamUrl(radio);
  };

  const handleGoToWebsite = (event: React.MouseEvent) => {
    event.stopPropagation();
    openStationWebsite(radio);
  };
  const handleStopPropagation = (event: React.MouseEvent) => {
    event.stopPropagation();
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={`Options for ${radio.name}`}
              disabled={disabled || isUpdating}
              onClick={handleStopPropagation}
              ref={trigger}
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {isSession && onSave ? (
            <>
              <DropdownMenuItem onClick={handleSave}>
                <BookmarkPlusIcon />
                Save
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}

          {song ? (
            <IdentifySongItem {...song} opener={trigger} radio={radio} />
          ) : null}
          {hasSongList ? (
            <FoundSongsItem onOpen={() => setIsListOpen(true)} />
          ) : null}
          <DropdownMenuItem onClick={handleCopyStreamLink}>
            <CopyIcon />
            Copy stream URL
          </DropdownMenuItem>

          {Boolean(radio.websiteUrl?.trim()) && (
            <DropdownMenuItem onClick={handleGoToWebsite}>
              <ExternalLinkIcon />
              Website
            </DropdownMenuItem>
          )}

          {!isSession && (
            <>
              <DropdownMenuSeparator />

              <DropdownMenuItem onClick={handleEdit}>
                <PencilIcon />
                Edit
              </DropdownMenuItem>

              {onToggle ? (
                <DropdownMenuItem disabled={isUpdating} onClick={handleToggle}>
                  {radio.enabled ? (
                    <>
                      <ToggleRightIcon />
                      Hide
                    </>
                  ) : (
                    <>
                      <ToggleLeftIcon />
                      Show
                    </>
                  )}
                </DropdownMenuItem>
              ) : null}
            </>
          )}

          <DropdownMenuSeparator />

          {onRemoveNode ? (
            <DropdownMenuItem
              onClick={(event) => {
                event.stopPropagation();
                onRemoveNode();
              }}
              variant="destructive"
            >
              <XIcon />
              Remove node
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={handleDelete} variant="destructive">
            {isSession ? (
              <>
                <XIcon />
                Remove
              </>
            ) : (
              <>
                <Trash2Icon />
                Delete
              </>
            )}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {hasSongList ? (
        <FoundSongsPanel
          anchor={trigger}
          onOpenChange={setIsListOpen}
          open={isListOpen}
        />
      ) : null}
    </>
  );
}
