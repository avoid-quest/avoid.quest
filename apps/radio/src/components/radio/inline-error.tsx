import { Alert, cn } from "@avoid.quest/ui";

/** The one way an inline error looks anywhere in the app: a compact alert. */
export function InlineError({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Alert
      className={cn(
        "bg-destructive/10 w-auto rounded-md border-0 px-2.5 py-1.5 text-xs",
        className
      )}
      variant="destructive"
    >
      {children}
    </Alert>
  );
}
