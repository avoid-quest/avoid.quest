import { PlayPauseButton } from "@avoid.quest/ui";
import type { ComponentProps } from "react";

import { useIsSlow } from "@/lib/hooks/use-is-slow";

type SourcePlayButtonProps = Omit<
  ComponentProps<typeof PlayPauseButton>,
  "allowCancelWhileLoading" | "variant"
>;

export function SourcePlayButton({
  isLoading,
  isPlaying,
  ...props
}: SourcePlayButtonProps) {
  const isSlow = useIsSlow(Boolean(isLoading));
  const isOn = Boolean(isPlaying || isLoading);
  return (
    <PlayPauseButton
      {...props}
      allowCancelWhileLoading
      isLoading={isSlow}
      isPlaying={isOn}
      variant={isOn ? "outline" : "default"}
    />
  );
}
