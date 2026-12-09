"use client";

import { cn } from "@avoid.quest/ui";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { CircleIcon } from "lucide-react";
import type * as React from "react";

function RadioGroup<Value extends string = string>({
  className,
  ...props
}: Omit<RadioGroupPrimitive.Props<Value>, "className"> & {
  className?: string;
}) {
  return (
    <RadioGroupPrimitive
      className={cn("grid gap-3", className)}
      data-slot="radio-group"
      {...props}
    />
  );
}

function RadioGroupItem({
  className,
  ...props
}: Omit<React.ComponentProps<typeof Radio.Root>, "className"> & {
  className?: string;
}) {
  return (
    <Radio.Root
      className={cn(
        "aspect-square size-4 shrink-0 cursor-pointer rounded-full border border-input text-primary shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:ring-destructive/40 dark:focus-visible:ring-ring",
        className
      )}
      data-slot="radio-group-item"
      {...props}
    >
      <Radio.Indicator
        className="relative flex size-full items-center justify-center"
        data-slot="radio-group-indicator"
      >
        <CircleIcon className="size-2 fill-primary" />
      </Radio.Indicator>
    </Radio.Root>
  );
}

export { RadioGroup, RadioGroupItem };
