/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */

import {
  Card,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@avoid.quest/ui";
import { FilterIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";

import { SearchField } from "@/components/radio/search-field";
import { AVAILABLE_EFFECTS } from "@/lib/audio";
import type { EffectType } from "@/lib/audio";
import { isEffectContainerType } from "@/lib/audio/dsp/routing/effect-tree";
import { ignoreToastDismiss } from "@/lib/toast-layer";

import { EFFECT_ICONS } from "./effect-constants";

/** One card in a picker: an effect here, a node in the Node palette. */
export type PickerItem = {
  id: string;
  name: string;
  description?: string;
  /** A small sans tag under the name, e.g. the effect family. */
  badge?: string;
  icon: LucideIcon;
  /** Tints the icon tile, e.g. a platform's colour. */
  iconColor?: string;
};

export type PickerSection<TItem extends PickerItem> = {
  /** Shown above the section's cards; omit for a single list. */
  title?: string;
  items: readonly TItem[];
};

function PickerOption<TItem extends PickerItem>({
  item,
  id,
  active,
  onSelect,
}: {
  item: TItem;
  id: string;
  active: boolean;
  onSelect: (item: TItem) => void;
}) {
  const Icon = item.icon;

  return (
    <Card
      aria-selected={active}
      className="hover:bg-muted/40 focus-visible:ring-ring/50 data-active:bg-muted/40 data-active:ring-ring cursor-pointer flex-row items-start gap-3 rounded-md p-3 transition-colors outline-none focus-visible:ring-[3px]"
      data-active={active || undefined}
      id={id}
      onClick={() => onSelect(item)}
      role="option"
      size="sm"
      tabIndex={-1}
    >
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
        {item.badge ? (
          <span className="bg-muted text-muted-foreground mt-1 inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium">
            {item.badge}
          </span>
        ) : null}
        {item.description ? (
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            {item.description}
          </p>
        ) : null}
      </div>
    </Card>
  );
}

function matches(item: PickerItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    item.name.toLowerCase().includes(needle) ||
    (item.description?.toLowerCase().includes(needle) ?? false)
  );
}

/**
 * The picker body: a search field over sections of cards. Typing filters by
 * name and description; arrows choose the active match and Enter picks it.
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
  const [searchQuery, setSearchQuery] = useState("");
  // By id, so entries arriving around it keep it active; gone, the first is.
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  function updateSearchQuery(event: ChangeEvent<HTMLInputElement>) {
    setSearchQuery(event.target.value);
    setActiveItemId(null);
  }

  const filtered = sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => matches(item, searchQuery)),
    }))
    .filter((section) => section.items.length > 0);

  const items = filtered.flatMap((section) => section.items);
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeItemId)
  );
  const active = items[activeIndex];
  const optionId = (id: string) => `${listId}-${id}`;
  const activeId = active ? optionId(active.id) : undefined;
  useEffect(() => {
    if (activeId) {
      list.current?.ownerDocument.getElementById(activeId)?.scrollIntoView?.({
        block: "nearest",
      });
    }
  }, [activeId]);

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (items.length === 0) {
      return;
    }
    if (event.key === "Enter" && active) {
      event.preventDefault();
      onSelect(active);
      return;
    }
    let next: number;
    switch (event.key) {
      case "ArrowDown": {
        next = (activeIndex + 1) % items.length;
        break;
      }
      case "ArrowUp": {
        next = (activeIndex - 1 + items.length) % items.length;
        break;
      }
      case "Home": {
        next = 0;
        break;
      }
      case "End": {
        next = items.length - 1;
        break;
      }
      default: {
        return;
      }
    }
    event.preventDefault();
    setActiveItemId(items[next]?.id ?? null);
  }

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col gap-4", className)}>
      <SearchField
        aria-activedescendant={activeId}
        aria-controls={filtered.length > 0 ? listId : undefined}
        aria-haspopup="listbox"
        autoFocus
        className="shrink-0"
        onChange={updateSearchQuery}
        onKeyDown={handleSearchKeyDown}
        placeholder={placeholder}
        value={searchQuery}
      />

      {filtered.length === 0 ? (
        <p className="text-muted-foreground py-6 text-center text-xs">
          {emptyText}
        </p>
      ) : (
        <div
          aria-label="Search results"
          className="max-h-128 min-h-0 flex-1 space-y-4 overflow-y-auto pr-1"
          id={listId}
          ref={list}
          role="listbox"
        >
          {filtered.map((section) => (
            <section
              aria-label={section.title}
              className="space-y-2"
              key={section.title ?? "items"}
            >
              {section.title ? (
                <h3 className="text-muted-foreground text-xs font-medium">
                  {section.title}
                </h3>
              ) : null}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {section.items.map((item) => (
                  <PickerOption
                    active={active?.id === item.id}
                    id={optionId(item.id)}
                    item={item}
                    key={item.id}
                    onSelect={onSelect}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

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
  const effects: EffectItem[] = AVAILABLE_EFFECTS.filter(
    (effect) => allowContainers || !isEffectContainerType(effect.type)
  ).map((effect) => ({
    badge: effect.family,
    description: effect.description,
    icon: EFFECT_ICONS[effect.type] ?? FilterIcon,
    id: effect.type,
    name: effect.name,
    type: effect.type,
  }));

  return (
    <Dialog
      onOpenChange={ignoreToastDismiss((open) => {
        if (!open) {
          onClose();
        }
      })}
      open
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-3xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>Add effect</DialogTitle>
          <DialogDescription>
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
