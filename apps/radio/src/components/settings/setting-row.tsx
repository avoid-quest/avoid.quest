import { cn, Field, FieldLabel, FieldTitle } from "@avoid.quest/ui";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** A row of Settings: its name at the left, and at the right what sets it. */
export function SettingRow({
  children,
  controlId,
  icon: Icon,
  isWide = false,
  title,
}: {
  children: ReactNode;
  /** The control's id, so that the title names it. Without one the control must name itself. */
  controlId?: string;
  icon?: LucideIcon;
  /** The control takes half of the row, where there is room. */
  isWide?: boolean;
  title: string;
}) {
  const heading = (
    <>
      {Icon ? <Icon className="text-muted-foreground size-3.5" /> : null}
      {title}
    </>
  );
  return (
    <div className="py-3">
      <Field
        className={cn(
          isWide && "sm:grid sm:grid-cols-(--setting-columns) sm:items-center"
        )}
        orientation="horizontal"
      >
        {controlId ? (
          <FieldLabel htmlFor={controlId}>{heading}</FieldLabel>
        ) : (
          <FieldTitle>{heading}</FieldTitle>
        )}
        {children}
      </Field>
    </div>
  );
}
