import { cn } from "@avoid.quest/ui";
import type { ComponentProps } from "react";

export function FoldButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "focus-visible:ring-ring/50 flex items-center rounded outline-none focus-visible:ring-3",
        className
      )}
    />
  );
}
