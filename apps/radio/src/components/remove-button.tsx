import { Button, cn } from "@avoid.quest/ui";
import type { ComponentProps } from "react";

/** Takes something away that can come back. It turns red only under the pointer. */
export function RemoveButton({
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "className" | "variant"> & {
  className?: string;
}) {
  return (
    <Button
      className={cn(
        // oxlint-disable-next-line shadcn/no-restyle -- kit: a ghost Button keeps its colour under the pointer, and a destructive one is always red. A ghost that warns under the pointer would replace this.
        "hover:bg-destructive/10 hover:text-destructive",
        className
      )}
      variant="ghost"
      {...props}
    />
  );
}
