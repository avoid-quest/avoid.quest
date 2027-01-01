/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */

import { isContainerType, OPENDAW_EFFECTS } from "@avoid.quest/media/opendaw";
import type { EffectDescription } from "@avoid.quest/media/opendaw";
import {
  Autocomplete,
  AutocompleteEmpty,
  AutocompleteGroup,
  AutocompleteGroupLabel,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteRow,
  Card,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  useIsMobile,
} from "@avoid.quest/ui";
import { SearchIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";

import type { EffectType } from "@/lib/audio";

import { effectIcon } from "./effect-constants";

/** One card in a picker: an effect here, a node in the Node palette. */
export type PickerItem = {
  id: string;
  name: string;
  description?: string;
  /** What else finds it, unseen. */
  keywords?: string;
  icon: LucideIcon;
  /** Tints the icon tile, e.g. a platform's colour. */
  iconColor?: string;
};

export type PickerSection<TItem extends PickerItem> = {
  /** Shown above the section's cards; omit for a single list. */
  title?: string;
  items: readonly TItem[];
};

function PickerCard({ item }: { item: PickerItem }) {
  const Icon = item.icon;

  return (
    <>
      <div
        className="bg-muted flex size-8 shrink-0 items-center justify-center rounded-sm"
        style={
          item.iconColor
            ? { backgroundColor: `${item.iconColor}1a` }
            : undefined
        }
      >
        <Icon
          className="size-4"
          style={item.iconColor ? { color: item.iconColor } : undefined}
        />
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm leading-tight font-medium">
          {item.name}
        </h3>
        {item.description ? (
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            {item.description}
          </p>
        ) : null}
      </div>
    </>
  );
}

const holds = (text: string | undefined, query: string): boolean =>
  text?.toLowerCase().includes(query.trim().toLowerCase()) ?? false;

const matches = (
  { description, keywords, name }: PickerItem,
  query: string
): boolean => [name, description, keywords].some((text) => holds(text, query));

/** Those whose name has it come first: a description can name another effect. */
const byName = <TItem extends PickerItem>(
  items: readonly TItem[],
  query: string
): TItem[] =>
  items.toSorted(
    (one, other) =>
      Number(holds(other.name, query)) - Number(holds(one.name, query))
  );

function toRows<TItem>(items: readonly TItem[], columns: number): TItem[][] {
  return Array.from({ length: Math.ceil(items.length / columns) }, (_, row) =>
    items.slice(row * columns, (row + 1) * columns)
  );
}

/**
 * The picker body: a search field over sections of cards. Typing filters by
 * name, description and keywords; arrows choose the active match and Enter picks it.
 */
export function PickerList<TItem extends PickerItem>({
  sections,
  onSelect,
  placeholder,
  emptyText,
  className,
}: {
  sections: readonly PickerSection<TItem>[];
  onSelect: (item: TItem) => void;
  placeholder: string;
  emptyText: string;
  className?: string;
}) {
  // Tailwind's `sm`, where the cards stand side by side.
  const columns = useIsMobile(640) ? 1 : 2;
  const [query, setQuery] = useState("");

  return (
    <Autocomplete
      autoHighlight="always"
      filter={matches}
      grid
      highlightItemOnHover={false}
      inline
      items={sections.map((section) => ({
        ...section,
        items: byName(section.items, query),
      }))}
      itemToStringValue={(item: TItem) => item.name}
      onValueChange={setQuery}
      open
    >
      <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
        <InputGroup className="shrink-0">
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" className="size-3.5" />
          </InputGroupAddon>
          <AutocompleteInput
            aria-label={placeholder.replace("…", "")}
            // The group draws its focus ring for this slot.
            data-slot="input-group-control"
            maxLength={200}
            placeholder={placeholder}
            render={<InputGroupInput />}
            type="search"
            variant="flush"
          />
        </InputGroup>
        <AutocompleteEmpty>
          <span className="block text-xs">{emptyText}</span>
        </AutocompleteEmpty>
        <AutocompleteList
          aria-label="Search results"
          // oxlint-disable-next-line shadcn/no-restyle -- kit: an AutocompleteList is a menu with room around its rows; cards end where the search field does. A flush list would replace this.
          className="mt-4 max-h-128 min-h-0 flex-1 p-0 data-empty:hidden"
        >
          {(section: PickerSection<TItem>) => (
            <AutocompleteGroup
              className="not-first:mt-4"
              items={section.items}
              key={section.title ?? "items"}
            >
              {section.title ? (
                // oxlint-disable-next-line shadcn/no-restyle -- kit: an AutocompleteGroupLabel stands over the rows of a menu; this one is a heading over cards, flush with them.
                <AutocompleteGroupLabel className="p-0 font-medium">
                  {section.title}
                </AutocompleteGroupLabel>
              ) : null}
              {toRows(section.items, columns).map((row) => (
                <AutocompleteRow className="not-first:mt-2" key={row[0]?.id}>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {row.map((item) => (
                      <AutocompleteItem
                        // oxlint-disable-next-line shadcn/no-restyle -- kit: an AutocompleteItem is a row of a menu; in columns each is a Card that lights up by its edge. An item that is a card would replace this.
                        className="hover:bg-muted/40 data-highlighted:bg-muted/40 data-highlighted:border-ring data-highlighted:text-card-foreground cursor-pointer flex-row items-start gap-3 p-3 transition-colors"
                        key={item.id}
                        onClick={() => onSelect(item)}
                        render={<Card size="sm" />}
                        value={item}
                      >
                        <PickerCard item={item} />
                      </AutocompleteItem>
                    ))}
                  </div>
                </AutocompleteRow>
              ))}
            </AutocompleteGroup>
          )}
        </AutocompleteList>
      </div>
    </Autocomplete>
  );
}

/** openDAW's word for what an effect is, "Graphical EQ" for Revamp, and its tags. */
export const effectKeywords = ({ brief, tags }: EffectDescription): string =>
  `${brief} ${tags.join(" ")}`;

type EffectPickerProps = {
  onSelect: (effectType: EffectType) => void;
  onClose: () => void;
  allowContainers?: boolean;
};

type EffectItem = PickerItem & { type: EffectType };

export function EffectPicker({
  onSelect,
  onClose,
  allowContainers = true,
}: EffectPickerProps) {
  const effects: EffectItem[] = OPENDAW_EFFECTS.filter(
    (effect) => allowContainers || !isContainerType(effect.type)
  ).map((effect) => ({
    description: effect.description,
    icon: effectIcon(effect.type),
    id: effect.type,
    keywords: effectKeywords(effect),
    name: effect.name,
    type: effect.type,
  }));

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <DialogContent className="flex flex-col overflow-hidden" size="3xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>Add effect</DialogTitle>
          <DialogDescription className="sr-only">
            Type to search. Use arrow keys to choose and Enter to add.
          </DialogDescription>
        </DialogHeader>

        <PickerList
          emptyText="No effects found. Try a different search term."
          onSelect={(effect) => onSelect(effect.type)}
          placeholder="Search effects…"
          sections={[{ items: effects }]}
        />
      </DialogContent>
    </Dialog>
  );
}
