import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
} from "@avoid.quest/ui";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { FoldButton } from "@/components/fold-button";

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
  "font-mono text-2xs text-muted-foreground uppercase tracking-wider";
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
      <div
        className={cn(
          "border-border-subtle basis-full border-t pt-2",
          className
        )}
      >
        <Collapsible onOpenChange={setOpen} open={open}>
          <CollapsibleTrigger
            render={<FoldButton className="w-full justify-between" />}
          >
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
      </div>
    );
  }

  return (
    <div
      className={cn("border-border-subtle basis-full border-t pt-2", className)}
    >
      {title?.trim() ? <div className={titleClassName}>{title}</div> : null}
      <div className={cn(rowClassName, title?.trim() && "pt-2")}>
        {children}
      </div>
    </div>
  );
}
