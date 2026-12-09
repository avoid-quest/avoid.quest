import { Button } from "@avoid.quest/ui";
import { FileAudioIcon, Link2Icon, XIcon } from "lucide-react";

type DeckFooterProps = {
  isFileSource?: boolean;
  onChangeUrl?: () => void;
  onClear: () => void;
  onChangeDevice?: () => void;
  isDeviceInput?: boolean;
};

export function DeckFooter({
  isFileSource = false,
  onChangeUrl,
  onClear,
  onChangeDevice,
  isDeviceInput = false,
}: DeckFooterProps) {
  const changeHandler = isDeviceInput ? onChangeDevice : onChangeUrl;
  let changeLabel = "Change source";
  if (isDeviceInput) {
    changeLabel = "Change device";
  } else if (isFileSource) {
    changeLabel = "Change file";
  }
  const ChangeIcon = isFileSource ? FileAudioIcon : Link2Icon;

  return (
    <div className="border-border-subtle flex gap-1 border-t pt-1.5">
      {changeHandler ? (
        <Button
          className="flex-1"
          onClick={changeHandler}
          size="sm"
          variant="ghost"
        >
          <ChangeIcon className="size-3.5" />
          {changeLabel}
        </Button>
      ) : null}
      <Button
        className="hover:bg-destructive/10 hover:text-destructive flex-1"
        onClick={onClear}
        size="sm"
        title="Remove the source. Effects and channel settings stay."
        variant="ghost"
      >
        <XIcon className="size-3.5" />
        Eject
      </Button>
    </div>
  );
}
