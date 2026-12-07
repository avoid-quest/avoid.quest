import { cn } from "@avoid.quest/ui";

/** The one way an inline error looks anywhere in the app. */
export function InlineError({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "bg-destructive/10 text-destructive rounded-md px-2.5 py-1.5 text-xs",
        className
      )}
      role="alert"
    >
      {children}
    </p>
  );
}
