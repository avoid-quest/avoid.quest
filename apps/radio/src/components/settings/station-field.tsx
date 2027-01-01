import { Field, FieldLabel } from "@avoid.quest/ui";
import type { ReactNode } from "react";

/** A field of a station that was found, in the box below what it was found with. */
export function StationField({
  children,
  controlId,
  label,
}: {
  children: ReactNode;
  controlId: string;
  label: ReactNode;
}) {
  return (
    // oxlint-disable-next-line shadcn/no-restyle -- kit: a Field keeps 8 px between its label and its control; in these narrow boxes they are 6 px apart. A small Field would replace this.
    <Field className="gap-1.5">
      <FieldLabel htmlFor={controlId}>{label}</FieldLabel>
      {children}
    </Field>
  );
}
