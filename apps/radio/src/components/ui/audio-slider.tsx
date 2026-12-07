/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
"use client";

import { cn, useControlReset, useFineWheel } from "@avoid.quest/ui";
import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import {
  type ComponentProps,
  type CSSProperties,
  type Ref,
  type SyntheticEvent,
  useState,
} from "react";

type BaseSliderRootProps = Omit<
  ComponentProps<typeof SliderPrimitive.Root<readonly number[]>>,
  | "className"
  | "defaultValue"
  | "minStepsBetweenValues"
  | "onValueChange"
  | "onValueCommitted"
  | "ref"
  | "value"
>;

export type AudioSliderProps = BaseSliderRootProps & {
  className?: string;
  defaultValue?: number[];
  value?: number[];
  minStepsBetweenThumbs?: number;
  onValueChange?: (value: number[]) => void;
  onValueCommit?: (value: number[]) => void;
  ref?: Ref<HTMLDivElement>;
  /** "fader" draws a thicker track with a bar thumb, for mixer-style level controls. */
  variant?: "default" | "fader";
  /** "lg" makes a fader cap bigger, for the one control you grab while performing. */
  size?: "default" | "lg";
  /** Gesture reset target; defaults to the initial defaultValue. */
  resetValue?: number[];
  /** Snap pointer changes near the reset target; keyboard and wheel nudges stay precise. */
  snapToDefault?: boolean;
  /** Whole-value wheel steps for discrete parameters; continuous parameters use 0.01. */
  wheelStep?: number;
  defaultMarkerValue?: number;
  rangeOriginValue?: number;
  "aria-label"?: string;
  "aria-valuetext"?: string;
};

type SliderOrientation = NonNullable<AudioSliderProps["orientation"]>;

function getSliderValues({
  defaultValue,
  min,
  value,
}: {
  defaultValue: number[] | undefined;
  min: number;
  value: number[] | undefined;
}) {
  if (Array.isArray(value)) {
    return value;
  }

  if (Array.isArray(defaultValue)) {
    return defaultValue;
  }

  return [min];
}

function getPercent(value: number, min: number, max: number) {
  if (max === min) {
    return 0;
  }
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
}

function getRangeStyle({
  orientation,
  originPercent,
  valuePercent,
}: {
  orientation: SliderOrientation;
  originPercent: number | undefined;
  valuePercent: number;
}) {
  if (originPercent === undefined) {
    return;
  }

  if (orientation === "vertical") {
    return {
      bottom: `${Math.min(originPercent, valuePercent)}%`,
      height: `${Math.abs(valuePercent - originPercent)}%`,
    } satisfies CSSProperties;
  }

  return {
    left: `${Math.min(originPercent, valuePercent)}%`,
    width: `${Math.abs(valuePercent - originPercent)}%`,
  } satisfies CSSProperties;
}

function getMarkerStyle({
  markerPercent,
  orientation,
}: {
  markerPercent: number | undefined;
  orientation: SliderOrientation;
}) {
  if (markerPercent === undefined) {
    return;
  }

  if (orientation === "vertical") {
    return {
      bottom: `${markerPercent}%`,
    } satisfies CSSProperties;
  }

  return {
    left: `${markerPercent}%`,
  } satisfies CSSProperties;
}

function getThumbShapeClass(
  isFader: boolean,
  orientation: SliderOrientation,
  size: "default" | "lg"
): string {
  if (!isFader) {
    return "size-4 rounded-full";
  }
  // A fader cap: a bar with a centre grip line across it.
  const grip = "relative after:absolute after:bg-primary/50 after:content-['']";
  if (orientation === "vertical") {
    const dims = size === "lg" ? "h-5 w-9" : "h-3.5 w-7";
    return `${dims} rounded-sm ${grip} after:inset-x-1.5 after:top-1/2 after:h-px after:-translate-y-1/2`;
  }
  const dims = size === "lg" ? "h-9 w-5" : "h-7 w-3.5";
  return `${dims} rounded-sm ${grip} after:inset-y-1.5 after:left-1/2 after:w-px after:-translate-x-1/2`;
}

/** The thumb a reset gesture landed on, or null for the track. */
function getGestureThumbIndex(event: SyntheticEvent): number | null {
  const { target } = event;
  const thumb =
    target instanceof Element
      ? target.closest<HTMLElement>('[data-slot="slider-thumb"]')
      : null;
  const index = Number(thumb?.dataset.index);
  return Number.isInteger(index) ? index : null;
}

function composeHandlers<E extends SyntheticEvent>(
  original: ((event: E) => void) | undefined,
  gesture: (event: E) => void
) {
  return (event: E) => {
    original?.(event);
    if (!event.defaultPrevented) {
      gesture(event);
    }
  };
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") {
    ref(value);
  } else if (ref) {
    ref.current = value;
  }
}

function Slider({
  className,
  defaultValue,
  defaultMarkerValue,
  value,
  min = 0,
  max = 100,
  step = 1,
  wheelStep,
  minStepsBetweenThumbs = 0,
  ref: forwardedRef,
  onValueChange,
  onValueCommit,
  disabled = false,
  orientation = "horizontal",
  rangeOriginValue,
  resetValue,
  snapToDefault = false,
  variant = "default",
  size = "default",
  "aria-label": ariaLabel,
  "aria-valuetext": ariaValueText,
  ...props
}: AudioSliderProps) {
  const isFader = variant === "fader";
  const thumbShapeClass = getThumbShapeClass(isFader, orientation, size);
  const [internalValue, setInternalValue] = useState(() =>
    getSliderValues({ defaultValue, min, value })
  );
  const values = value ?? internalValue;
  const resetValues = resetValue ?? defaultValue;

  function applyValueChange(next: number[]) {
    if (value === undefined) {
      setInternalValue(next);
    }
    onValueChange?.(next);
  }

  const {
    changeValues: handleValueChange,
    elementRef,
    getRequestedValues,
    inputValues,
  } = useFineWheel<HTMLDivElement>({
    disabled,
    max,
    min,
    minDistance: minStepsBetweenThumbs * step,
    onChange: applyValueChange,
    onCommit: onValueCommit,
    values,
    wheelStep: wheelStep ?? 0.01,
  });

  const mergedRef = (node: HTMLDivElement | null) => {
    const cleanup = elementRef(node);
    assignRef(forwardedRef, node);
    return () => {
      cleanup?.();
      assignRef(forwardedRef, null);
    };
  };

  function handleSliderValueChange(
    next: readonly number[],
    details: { readonly reason: string }
  ) {
    const nextArray = [...next];
    const isKeyboard =
      details.reason === "keyboard" || details.reason === "input-change";
    handleValueChange(
      snapToDefault && resetValues && !isKeyboard
        ? nextArray.map((entry, index) => {
            const target = resetValues[index];
            return target !== undefined &&
              Math.abs(entry - target) < (max - min) * 0.02
              ? target
              : entry;
          })
        : nextArray
    );
  }

  function handleSliderValueCommitted(next: readonly number[]) {
    onValueCommit?.([...next]);
  }

  const reset = useControlReset(
    disabled || resetValues === undefined
      ? undefined
      : (event) => {
          const clamp = (entry: number) => Math.max(min, Math.min(max, entry));
          // A gesture on one thumb resets only that thumb, stopping short of
          // its neighbours as a drag would; the track resets all.
          const thumbIndex = getGestureThumbIndex(event);
          const current = getRequestedValues();
          const distance = minStepsBetweenThumbs * step;
          const next =
            thumbIndex === null
              ? resetValues.map(clamp)
              : current.map((entry, index) => {
                  if (index !== thumbIndex) {
                    return entry;
                  }
                  const lower =
                    (current[index - 1] ?? min - distance) + distance;
                  const upper =
                    (current[index + 1] ?? max + distance) - distance;
                  const target = resetValues[index] ?? resetValues[0] ?? entry;
                  return clamp(Math.min(upper, Math.max(lower, target)));
                });
          handleValueChange(next);
          onValueCommit?.(next);
        }
  );

  const markerPercent =
    defaultMarkerValue === undefined
      ? undefined
      : getPercent(defaultMarkerValue, min, max);
  const valuePercent = getPercent(inputValues[0] ?? min, min, max);
  const originPercent =
    rangeOriginValue === undefined
      ? undefined
      : getPercent(rangeOriginValue, min, max);
  const rangeStyle = getRangeStyle({
    orientation,
    originPercent,
    valuePercent,
  });
  const markerStyle = getMarkerStyle({
    markerPercent,
    orientation,
  });

  return (
    <SliderPrimitive.Root
      className={cn(
        "relative flex touch-none select-none items-center data-[orientation=vertical]:h-full data-[orientation=vertical]:min-h-44 data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-auto data-[orientation=vertical]:flex-col data-disabled:opacity-50 [@media(pointer:coarse)]:data-[orientation=horizontal]:min-h-11 [@media(pointer:coarse)]:data-[orientation=vertical]:min-w-11",
        className
      )}
      data-slot="slider"
      data-variant={variant}
      defaultValue={defaultValue}
      disabled={disabled}
      max={max}
      min={min}
      minStepsBetweenValues={minStepsBetweenThumbs}
      onValueChange={handleSliderValueChange}
      onValueCommitted={onValueCommit ? handleSliderValueCommitted : undefined}
      orientation={orientation}
      ref={mergedRef}
      step={step}
      value={inputValues}
      {...props}
      onContextMenu={composeHandlers(props.onContextMenu, reset.onContextMenu)}
      onDoubleClick={composeHandlers(props.onDoubleClick, reset.onDoubleClick)}
      onPointerCancelCapture={composeHandlers(
        props.onPointerCancelCapture,
        reset.onPointerCancelCapture
      )}
      onPointerDownCapture={composeHandlers(
        props.onPointerDownCapture,
        reset.onPointerDownCapture
      )}
      onPointerMoveCapture={composeHandlers(
        props.onPointerMoveCapture,
        reset.onPointerMoveCapture
      )}
      onPointerUpCapture={composeHandlers(
        props.onPointerUpCapture,
        reset.onPointerUpCapture
      )}
    >
      <SliderPrimitive.Control
        className="relative flex w-full grow cursor-pointer items-center data-[orientation=vertical]:h-full data-[orientation=vertical]:w-auto data-disabled:cursor-not-allowed data-[orientation=vertical]:flex-col"
        data-slot="slider-control"
      >
        <SliderPrimitive.Track
          className={cn(
            "relative grow overflow-hidden rounded-full bg-muted data-[orientation=vertical]:h-full data-[orientation=horizontal]:w-full",
            isFader && size === "lg" && "data-[orientation=horizontal]:h-3",
            isFader && size !== "lg" && "data-[orientation=horizontal]:h-2",
            isFader && "data-[orientation=vertical]:w-2",
            !isFader &&
              "data-[orientation=horizontal]:h-1.5 data-[orientation=vertical]:w-1.5"
          )}
          data-slot="slider-track"
        >
          {rangeStyle ? (
            <div
              className="absolute bg-primary data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full"
              data-orientation={orientation}
              data-slot="slider-default-origin-range"
              style={rangeStyle}
            />
          ) : (
            <SliderPrimitive.Indicator
              className={cn(
                "absolute bg-primary data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full"
              )}
              data-slot="slider-range"
            />
          )}
          {markerStyle && (
            <span
              className="pointer-events-none absolute z-10 bg-foreground/60 data-[orientation=horizontal]:h-full data-[orientation=vertical]:h-px data-[orientation=horizontal]:w-px data-[orientation=vertical]:w-full"
              data-orientation={orientation}
              data-slot="slider-default-marker"
              style={markerStyle}
            />
          )}
        </SliderPrimitive.Track>
        {Array.from({ length: inputValues.length }, (_, index) => (
          <SliderPrimitive.Thumb
            aria-label={ariaLabel}
            aria-valuetext={ariaValueText}
            className={cn(
              "block shrink-0 border border-primary light:border-primary/80 bg-white light:bg-background shadow-sm ring-ring/50 transition-[color,box-shadow] hover:ring-4 has-[:focus-visible]:outline-hidden has-[:focus-visible]:ring-4 data-disabled:pointer-events-none data-disabled:opacity-50 dark:bg-white dark:has-[:focus-visible]:ring-ring",
              thumbShapeClass
            )}
            data-index={index}
            data-slot="slider-thumb"
            index={index}
            // biome-ignore lint/suspicious/noArrayIndexKey: thumb indices are positional
            key={index}
          />
        ))}
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  );
}

export { Slider };
