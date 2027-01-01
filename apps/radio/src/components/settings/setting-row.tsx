import { cn, Field, FieldLabel, FieldTitle } from "@avoid.quest/ui";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function SettingRow({
  children,
  controlId,
  icon: Icon,
  isWide = false,
  title,
}: {
  children: ReactNode;
  controlId?: string;
  icon?: LucideIcon;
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
