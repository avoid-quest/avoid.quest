import { cn, Empty, EmptyDescription, EmptyMedia } from "@avoid.quest/ui";
/** The compact empty state: an optional faint icon over one line of direction. */
export function EmptyHint({
  icon,
  children,
  className,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Empty className={cn("flex-none", className)}>
      {icon ? (
        <EmptyMedia className="-mb-1 [&_svg:not([class*='size-'])]:size-8">
          <span className="text-muted-foreground/40">{icon}</span>
        </EmptyMedia>
      ) : null}
      <EmptyDescription className="text-xs">{children}</EmptyDescription>
    </Empty>
  );
}
