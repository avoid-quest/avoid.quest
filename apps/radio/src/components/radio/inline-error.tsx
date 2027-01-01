import { cn } from "@avoid.quest/ui";

/** The one way an inline error looks anywhere in the app: a compact alert. */
export function InlineError({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "bg-destructive/10 text-destructive grid items-center gap-y-0.5 rounded-md px-2.5 py-1.5 text-left text-xs",
        className
      )}
      role="alert"
    >
      {children}
    </div>
  );
}
