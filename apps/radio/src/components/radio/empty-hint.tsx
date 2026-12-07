import { cn } from "@avoid.quest/ui";
import { Empty, EmptyDescription, EmptyMedia } from "@/components/ui/empty";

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
        <EmptyMedia className="mb-0 text-muted-foreground/40 [&_svg:not([class*='size-'])]:size-8">
          {icon}
        </EmptyMedia>
      ) : null}
      <EmptyDescription className="text-xs">{children}</EmptyDescription>
    </Empty>
  );
}
