/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes handlers */
/** biome-ignore-all lint/suspicious/noArrayIndexKey: points and steps are fixed indexed slots, without child state */
import { Button, Input, AudioSlider as Slider } from "@avoid.quest/ui";
import { useThrottler } from "@tanstack/react-pacer";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

import { curveAt } from "@/lib/node-graph/modulation-curve";
import type { ModulationPoint } from "@/lib/node-graph/modulation-schema";

import { ModuleKnob, ModuleSelect } from "./module-frame";

/** Local pattern feedback; expensive patch writes share the knob's 32 ms cadence. */
function usePattern<T>(value: T, onChange: (next: T) => void) {
  const [draft, setDraft] = useState({ source: value, value });
  if (draft.source !== value) {
    setDraft({ source: value, value });
  }
  const written = useRef(value);
  const throttler = useThrottler(
    (next: T) => {
      written.current = next;
      onChange(next);
    },
    {
      leading: true,
      onUnmount: (pending) => pending.flush(),
      trailing: true,
      wait: 32,
    }
  );
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the write that the throttle holds back, which is stale once Undo, reset or another editor replaces the pattern
  useEffect(() => {
    // Schema validation clones arrays, so our own write comes back as another one.
    if (JSON.stringify(value) !== JSON.stringify(written.current)) {
      throttler.cancel();
      written.current = value;
    }
  }, [value, throttler]);
  const change = (next: T, immediate = false) => {
    setDraft({ source: value, value: next });
    if (immediate) {
      throttler.cancel();
      written.current = next;
      onChange(next);
    } else {
      throttler.maybeExecute(next);
    }
  };
  // Bubble before ModuleControls schedules its history snapshot.
  const flush = () => throttler.flush();
  return {
    change,
    release: {
      onBlur: flush,
      onKeyDownCapture: (event: KeyboardEvent) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "z"
        ) {
          flush();
        }
      },
      onKeyUp: flush,
      onLostPointerCapture: flush,
      onPointerCancel: flush,
      onPointerUp: flush,
    },
    value: draft.source === value ? draft.value : value,
  };
}

// oxlint-disable-next-line shadcn/no-restyle -- kit: an Input is as round and wide as a form wants it; these hold two figures in a node. A compact Input would replace this.
const FIELD = "w-14 rounded bg-background px-1.5 md:text-xs";

export function StepsEditor({
  values: authoredValues,
  onChange,
}: {
  values: number[];
  onChange: (values: number[]) => void;
}) {
  const pattern = usePattern(authoredValues, onChange);
  const values = pattern.value;
  const [pulses, setPulses] = useState(4);
  const [draftCount, setDraftCount] = useState<{
    values: number[];
    text: string;
  } | null>(null);
  // Undo, reset or another editor's change replaces the pattern being edited.
  if (draftCount && draftCount.values !== values) {
    setDraftCount(null);
  }
  const commitCount = () => {
    setDraftCount(null);
    if (!draftCount || draftCount.values !== values) {
      return;
    }
    const enteredCount = Number(draftCount.text);
    if (draftCount.text.trim() === "" || !Number.isFinite(enteredCount)) {
      return;
    }
    const count = Math.max(1, Math.min(64, Math.trunc(enteredCount)));
    if (count !== values.length) {
      pattern.change(
        Array.from({ length: count }, (_, index) => values[index] ?? 0),
        true
      );
    }
  };
  const fieldId = useId();
  return (
    <div className="w-full space-y-2 px-2 pb-2" {...pattern.release}>
      <div className="flex items-center gap-2 text-xs">
        <label htmlFor={`${fieldId}-count`}>
          Steps{" "}
          <Input
            aria-label="Step count"
            className={FIELD}
            id={`${fieldId}-count`}
            max={64}
            min={1}
            onBlur={commitCount}
            onChange={(event) =>
              setDraftCount({ text: event.target.value, values })
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitCount();
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setDraftCount(null);
              }
            }}
            type="number"
            value={draftCount?.text ?? values.length}
          />
        </label>
        <label htmlFor={`${fieldId}-pulses`}>
          Pulses{" "}
          <Input
            aria-label="Euclidean pulses"
            className={FIELD}
            id={`${fieldId}-pulses`}
            max={values.length}
            min={0}
            onChange={(event) =>
              setPulses(
                Math.max(0, Math.min(values.length, Number(event.target.value)))
              )
            }
            type="number"
            value={pulses}
          />
        </label>
        <Button
          onClick={() => {
            const count = Math.min(values.length, pulses);
            pattern.change(
              values.map((_, index) =>
                (index * count) % values.length < count ? 1 : 0
              ),
              true
            );
          }}
          size="sm"
          variant="outline"
        >
          Euclidean
        </Button>
      </div>
      <div className="grid grid-cols-8 gap-1">
        {values.map((value, index) => (
          <div
            className="text-muted-foreground text-2xs flex flex-col gap-0.5 text-center"
            key={`step-${index + 1}`}
          >
            {index + 1}
            <div className="nopan contents">
              <Slider
                aria-label={`Step ${index + 1} value`}
                className="mx-auto data-[orientation=vertical]:h-12 data-[orientation=vertical]:min-h-0"
                max={1}
                min={0}
                onValueChange={([next = 0]) =>
                  pattern.change(
                    values.map((entry, position) =>
                      position === index ? next : entry
                    )
                  )
                }
                orientation="vertical"
                step={0.01}
                value={[value]}
              />
            </div>
            {value.toFixed(2)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Drag points; time and bend remain reachable from keyboard controls. */
export function CurveEditor({
  points: authoredPoints,
  onChange,
}: {
  points: ModulationPoint[];
  onChange: (points: ModulationPoint[]) => void;
}) {
  const pattern = usePattern(authoredPoints, onChange);
  const points = pattern.value;
  const [selected, setSelected] = useState(0);
  const dragging = useRef<number | null>(null);
  const index = Math.min(selected, points.length - 1);
  const current = points[index];
  if (!current) {
    return null;
  }
  const update = (point: Partial<ModulationPoint>) =>
    pattern.change(
      points.map((entry, position) =>
        position === index ? { ...entry, ...point } : entry
      )
    );
  const minTime = index === 0 ? 0 : (points[index - 1]?.time ?? 0) + 0.001;
  const maxTime =
    index === points.length - 1 ? 1 : (points[index + 1]?.time ?? 1) - 0.001;
  const path = Array.from(
    { length: 129 },
    (_, position) =>
      `${8 + (position / 128) * 272},${92 - curveAt(points, position / 128) * 84}`
  ).join(" ");
  return (
    <div className="w-full space-y-2 px-2 pb-2" {...pattern.release}>
      <svg
        aria-label="Envelope curve; edit point values below"
        className="nopan bg-muted/20 text-primary w-full touch-none rounded border"
        onLostPointerCapture={() => {
          dragging.current = null;
        }}
        onPointerDown={(event) => {
          const { target } = event;
          const point =
            target instanceof Element
              ? target.getAttribute("data-point")
              : null;
          if (point === null) {
            return;
          }
          dragging.current = Number(point);
          setSelected(Number(point));
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const active = dragging.current;
          if (active === null) {
            return;
          }
          const bounds = event.currentTarget.getBoundingClientRect();
          const value = Math.max(
            0,
            Math.min(
              1,
              (92 - ((event.clientY - bounds.top) / bounds.height) * 100) / 84
            )
          );
          const previous = points[active - 1]?.time ?? 0;
          const next = points[active + 1]?.time ?? 1;
          const margin = Math.min(0.001, (next - previous) / 4);
          const low = previous + margin;
          const high = next - margin;
          let time = Math.max(
            low,
            Math.min(
              high,
              (((event.clientX - bounds.left) / bounds.width) * 288 - 8) / 272
            )
          );
          if (active === 0) {
            time = 0;
          } else if (active === points.length - 1) {
            time = 1;
          }
          pattern.change(
            points.map((entry, position) =>
              position === active ? { ...entry, time, value } : entry
            )
          );
        }}
        onPointerUp={() => {
          dragging.current = null;
        }}
        role="img"
        viewBox="0 0 288 100"
      >
        <title>Modulation curve</title>
        <path d="M8 50H280 M144 8V92" opacity={0.15} stroke="currentColor" />
        <polyline
          fill="none"
          points={path}
          stroke="currentColor"
          strokeWidth={2}
        />
        {points.map((point, position) => (
          <circle
            className="cursor-grab"
            cx={8 + point.time * 272}
            cy={92 - point.value * 84}
            data-point={position}
            fill="currentColor"
            key={`point-${position + 1}`}
            opacity={position === index ? 1 : 0.6}
            r={5}
          />
        ))}
      </svg>
      <div className="flex flex-wrap items-start gap-2">
        <ModuleSelect
          label="Point"
          name="Curve point"
          onChange={(value) => setSelected(Number(value))}
          options={points.map((_, position) => ({
            label: String(position + 1),
            value: String(position),
          }))}
          value={String(index)}
        />
        {index > 0 && index < points.length - 1 ? (
          <ModuleKnob
            format={(value) => `${Math.round(value * 100)}%`}
            label="Time"
            max={maxTime}
            min={minTime}
            name="Point time"
            onChange={(time) => update({ time })}
            step={0.001}
            throttle={false}
            value={current.time}
          />
        ) : null}
        <ModuleKnob
          format={(value) => value.toFixed(2)}
          label="Value"
          max={1}
          min={0}
          name="Point value"
          onChange={(value) => update({ value })}
          step={0.01}
          throttle={false}
          value={current.value}
        />
        {index < points.length - 1 ? (
          <ModuleKnob
            format={(value) => value.toFixed(2)}
            label="Bend"
            max={1}
            min={-1}
            name="Point bend"
            onChange={(bend) => update({ bend })}
            step={0.01}
            throttle={false}
            value={current.bend}
          />
        ) : null}
      </div>
      <div className="flex gap-2">
        <Button
          onClick={() => {
            let gap = 1;
            for (let position = 2; position < points.length; position += 1) {
              if (
                (points[position]?.time ?? 0) -
                  (points[position - 1]?.time ?? 0) >
                (points[gap]?.time ?? 0) - (points[gap - 1]?.time ?? 0)
              ) {
                gap = position;
              }
            }
            const time =
              ((points[gap - 1]?.time ?? 0) + (points[gap]?.time ?? 1)) / 2;
            pattern.change(
              [
                ...points.slice(0, gap),
                { bend: 0, time, value: curveAt(points, time) },
                ...points.slice(gap),
              ],
              true
            );
            setSelected(gap);
          }}
          size="sm"
          variant="outline"
        >
          Add point
        </Button>
        <Button
          disabled={index === 0 || index === points.length - 1}
          onClick={() => {
            pattern.change(
              points.filter((_, position) => position !== index),
              true
            );
            setSelected(Math.max(0, index - 1));
          }}
          size="sm"
          variant="outline"
        >
          Remove point
        </Button>
      </div>
    </div>
  );
}
