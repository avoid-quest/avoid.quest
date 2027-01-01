import { Button, cn } from "@avoid.quest/ui";
import { HeadphonesIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

// oxlint-disable-next-line shadcn/no-restyle -- kit: a Button that is pressed has no mark of its own; on a desk one sees from afar which deck is on the headphones. A Button with a pressed ring would replace this.
const RING = "ring-foreground/30 ring-offset-background ring-2 ring-offset-1";

/** Puts a deck on the headphones. While it is there, the button has a ring. */
export function CueButton({
  children,
  className,
  isOn,
  ...props
}: Omit<
  ComponentProps<typeof Button>,
  "aria-pressed" | "children" | "className" | "variant"
> & {
  children: ReactNode;
  className?: string;
  isOn: boolean;
}) {
  return (
    <Button
      aria-pressed={isOn}
      className={cn(isOn && RING, className)}
      variant={isOn ? "default" : "outline"}
      {...props}
    >
      <HeadphonesIcon className="size-3.5" />
      <span className="text-2xs font-mono tracking-wider uppercase">
        {children}
      </span>
    </Button>
  );
}
