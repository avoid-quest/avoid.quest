import { cn } from "@avoid.quest/ui";
import type { ComponentProps } from "react";

const CHIP =
  "border-border-subtle bg-card text-muted-foreground relative flex h-5 items-center gap-1 rounded-sm border px-1.5 text-2xs tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50 after:absolute after:-inset-1.5";

const LIGHTS = {
  modulation: "border-primary/30 text-primary",
  solo: "border-primary/40 text-primary",
};

/** The tag on a cable that only says something. */
export function EdgeTag(props: Omit<ComponentProps<"span">, "className">) {
  return <span {...props} className={CHIP} />;
}

/** The tag on a cable that opens its settings. */
export function EdgeButton({
  isMuted = false,
  light,
  ...props
}: Omit<ComponentProps<"button">, "className" | "type"> & {
  isMuted?: boolean;
  /** What it does now, in the primary colour. */
  light?: keyof typeof LIGHTS | null;
}) {
  return (
    <button
      {...props}
      className={cn(
        CHIP,
        "hover:text-foreground",
        isMuted && "opacity-60",
        light && LIGHTS[light]
      )}
      type="button"
    />
  );
}
