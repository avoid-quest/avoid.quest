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
    <Empty className={cn("flex-none gap-3 p-6 md:p-6", className)}>
      {icon ? (
        <EmptyMedia className="text-muted-foreground/40 mb-0 [&_svg:not([class*='size-'])]:size-8">
          {icon}
        </EmptyMedia>
      ) : null}
      <EmptyDescription className="text-xs">{children}</EmptyDescription>
    </Empty>
  );
}
