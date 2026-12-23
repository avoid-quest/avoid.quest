import { PlayPauseButton } from "@avoid.quest/ui";
import type { ComponentProps } from "react";

import { useIsSlow } from "@/lib/hooks/use-is-slow";

type SourcePlayButtonProps = Omit<
  ComponentProps<typeof PlayPauseButton>,
  "allowCancelWhileLoading" | "variant"
>;

/**
 * Play for any source. It answers the press at once and turns only when the start takes a while,
 * and another press stops it, however long it takes.
 */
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
