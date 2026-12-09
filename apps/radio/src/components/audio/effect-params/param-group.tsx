import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
} from "@avoid.quest/ui";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

type ParamGroupProps = {
  title?: string;
  children: React.ReactNode;
  className?: string;
  /** Make the group collapsible. Default: false */
  collapsible?: boolean;
  /** Default open state when collapsible. Default: true */
  defaultOpen?: boolean;
};

const titleClassName =
  "font-mono text-[10px] text-muted-foreground uppercase tracking-wider";
const rowClassName = "flex flex-wrap items-start gap-x-2 gap-y-3";

export function ParamGroup({
  title,
  children,
  className,
  collapsible = false,
  defaultOpen = true,
}: ParamGroupProps) {
  const [open, setOpen] = useState(defaultOpen);

  if (collapsible && title?.trim()) {
    return (
      <Collapsible
        className={cn("border-border/50 basis-full border-t pt-2", className)}
        onOpenChange={setOpen}
        open={open}
      >
        <CollapsibleTrigger className="focus-visible:ring-ring flex w-full items-center justify-between rounded focus-visible:ring-2 focus-visible:outline-none">
          <span className={titleClassName}>{title}</span>
          <ChevronDownIcon
            className={cn(
              "text-muted-foreground size-3.5 transition-transform",
              open && "rotate-180"
            )}
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className={cn(rowClassName, "pt-2")}>{children}</div>
        </CollapsibleContent>
      </Collapsible>
    );
  }

  return (
    <div
      className={cn(
        "border-border/50 min-w-[9rem] flex-1 border-t pt-2",
        className
      )}
    >
      {title?.trim() ? <div className={titleClassName}>{title}</div> : null}
      <div className={cn(rowClassName, title?.trim() && "pt-2")}>
        {children}
      </div>
    </div>
  );
}
