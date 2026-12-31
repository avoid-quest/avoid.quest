/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import type { EffectParameter } from "@avoid.quest/media/opendaw";
import { cn, Switch } from "@avoid.quest/ui";

import type { EffectConfig } from "@/lib/audio";

import { ParameterControl } from "./parameter-control";
import type { ParameterBand } from "./parameter-rows";

type BandParamsProps = {
  bands: readonly ParameterBand[];
  effect: EffectConfig;
  onUpdate: (config: Partial<EffectConfig>) => void;
  targetPrefix?: string;
};

/** `High Pass` as `HP`. */
const initials = (name: string): string =>
  name.replaceAll(/(?<=\w)\w+|\s/gu, "");

/** `High-Pass Freq` in the column of `High Pass` as `Freq`. */
const inColumn = (name: string, band: string): string => {
  const plain = name.replaceAll("-", " ");
  return plain.startsWith(`${band} `) ? plain.slice(band.length + 1) : plain;
};

/** `15000 Hz` as `15000Hz`: on a phone a column has room for seven characters. */
const forColumn = (parameter: EffectParameter): EffectParameter =>
  parameter.kind === "number"
    ? {
        ...parameter,
        text: (value) => parameter.text(value).replace(" ", ""),
      }
    : parameter;

/** The bands of an equalizer as columns under its curve: a switch, then the band's own controls. */
export function BandParams({
  bands,
  effect,
  onUpdate,
  targetPrefix,
}: BandParamsProps) {
  return (
    <div className="flex gap-1">
      {bands.map(({ name, parameters, part }) => {
        const enabledKey = `${part}.enabled`;
        const enabled = Reflect.get(effect, enabledKey) !== false;
        const code = initials(name);
        return (
          <div
            className={cn(
              "border-border-subtle flex min-w-0 flex-1 flex-col items-center gap-1 rounded-md border px-1 py-1.5",
              !enabled && "opacity-50"
            )}
            key={part}
          >
            <span
              className="text-muted-foreground text-2xs font-mono tracking-wider whitespace-nowrap uppercase"
              title={name}
            >
              {code}
            </span>
            {parameters.map((parameter) =>
              parameter.key === enabledKey ? (
                <Switch
                  aria-label={`${code} enabled`}
                  checked={enabled}
                  key={parameter.key}
                  onCheckedChange={(checked) =>
                    onUpdate({ [enabledKey]: checked } as Partial<EffectConfig>)
                  }
                  size="sm"
                />
              ) : (
                <ParameterControl
                  effect={effect}
                  key={parameter.key}
                  label={inColumn(parameter.name, name)}
                  onUpdate={onUpdate}
                  parameter={forColumn(parameter)}
                  // A band column is 31-43px wide: fill it, drop the chevron and
                  // size the value like the knob values so "24 dB" still fits.
                  selectClassName="[&_button]:text-2xs! w-full [&_button]:w-full [&_button]:justify-center [&_button]:px-0! [&_button_svg]:hidden"
                  targetPrefix={targetPrefix}
                />
              )
            )}
          </div>
        );
      })}
    </div>
  );
}
