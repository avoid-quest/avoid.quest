// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { Button, Checkbox } from "@avoid.quest/ui";
import type {
  Announcements,
  DragEndEvent,
  UniqueIdentifier,
} from "@dnd-kit/core";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVerticalIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import { whyNotSaved } from "@/lib/browser-storage";
import {
  deleteRadio,
  reorderRadios,
  updateRadio,
  useAllRadios,
} from "@/lib/hooks/use-radios";

import { ConfirmDeleteDialog } from "../radio/confirm-delete-dialog";
import { RadioItemActions } from "../radio/radio-item-actions";
import { RadioLogo } from "../radio/radio-logo";
import { SearchField } from "../radio/search-field";
import { stationFallbackSubtitle } from "../radio/station-row";
import { RadioDialog } from "./radio-dialog";

/** Text, as the list compares it with. A station that was saved long ago may have a number. */
const idOf = (radio: Radio): string => radio.id?.toString() ?? "";

type SortableRadioItemProps = {
  radio: Radio;
  disabled?: boolean;
  sortDisabled?: boolean;
  onToggle: (radio: Radio, enabled: boolean) => void;
  onEdit: (radio: Radio) => void;
  onDelete: (radio: Radio) => void;
};

function SortableRadioItem({
  radio,
  disabled,
  sortDisabled,
  onToggle,
  onEdit,
  onDelete,
}: SortableRadioItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ disabled: sortDisabled, id: idOf(radio) });

  const OPACITY_DRAGGING = 0.5;
  const style = {
    opacity: isDragging ? OPACITY_DRAGGING : 1,
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const handleToggle = (checked: boolean | "indeterminate") => {
    onToggle(radio, checked === true);
  };

  return (
    <div
      className={`flex items-center gap-2 px-1 py-2 transition-colors ${
        isDragging ? "bg-muted/50" : ""
      } ${disabled || radio.enabled === false ? "opacity-50" : ""}`}
      ref={setNodeRef}
      style={style}
    >
      <button
        aria-label={`Reorder ${radio.name}`}
        className="text-muted-foreground/50 focus-visible:ring-ring/50 flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm outline-none select-none focus-visible:ring-3 active:cursor-grabbing [@media(pointer:coarse)]:size-11"
        type="button"
        {...attributes}
        {...listeners}
      >
        <GripVerticalIcon className="size-3.5" />
      </button>
      <RadioLogo
        decorative
        logoUrl={radio.logoUrl}
        name={radio.name}
        size="sm"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm">{radio.name}</span>
          {radio.enabled === false ? (
            <span className="text-muted-foreground shrink-0 text-xs">
              Hidden
            </span>
          ) : null}
        </div>
        <p className="text-muted-foreground truncate text-xs">
          {stationFallbackSubtitle(radio)}
        </p>
      </div>
      {/* The checkbox takes a finger 12 px beside it, too. */}
      <div className="flex items-center gap-3">
        <RadioItemActions
          disabled={disabled}
          onDelete={onDelete}
          onEdit={onEdit}
          radio={radio}
        />
        <Checkbox
          aria-label={`Show ${radio.name} in player`}
          checked={radio.enabled ?? true}
          className="shrink-0"
          disabled={disabled}
          onCheckedChange={handleToggle}
        />
      </div>
    </div>
  );
}

const WHITESPACE = /\s+/u;

function stationName(radios: Radio[] | undefined, id: UniqueIdentifier) {
  return (
    radios?.find((radio) => radio.id?.toString() === String(id))?.name ??
    "Station"
  );
}

export function RadioManagement() {
  const { data: radios } = useAllRadios();
  // Screen readers hear station names, not record ids, while reordering.
  const reorderAnnouncements: Announcements = {
    onDragCancel: ({ active }) =>
      `Moving ${stationName(radios, active.id)} was cancelled.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${stationName(radios, active.id)} moved to the place of ${stationName(radios, over.id)}.`
        : `${stationName(radios, active.id)} was dropped.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${stationName(radios, active.id)} is over ${stationName(radios, over.id)}.`
        : undefined,
    onDragStart: ({ active }) => `Picked up ${stationName(radios, active.id)}.`,
  };
  const [isUpdating, setIsUpdating] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"create" | "edit">("create");
  const [selectedRadio, setSelectedRadio] = useState<Radio | undefined>();
  const [deleteConfirm, setDeleteConfirm] = useState<Radio | null>(null);
  const [filter, setFilter] = useState("");
  const filterTerms = filter.toLowerCase().split(WHITESPACE).filter(Boolean);
  const isFiltering = filterTerms.length > 0;
  const visibleRadios = (radios ?? []).filter((radio) => {
    const haystack = [
      radio.name,
      radio.description,
      radio.placeTitle,
      radio.countryTitle,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return filterTerms.every((term) => haystack.includes(term));
  });

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleToggleRadio = async (radio: Radio, enabled: boolean) => {
    if (!radio.id) {
      return;
    }

    setIsUpdating(true);
    try {
      await updateRadio(String(radio.id), { enabled });
    } catch (error) {
      toast.error(whyNotSaved(error, "Couldn't update station"));
    } finally {
      setIsUpdating(false);
    }
  };

  const handleReorder = (reorderedRadios: Radio[]) => {
    setIsUpdating(true);
    try {
      // Get IDs in new order
      const orderedIds = reorderedRadios
        .map((radio) => (radio.id ? String(radio.id) : undefined))
        .filter((id): id is string => id !== undefined);

      reorderRadios(orderedIds);
    } catch {
      toast.error("Couldn't reorder stations");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (!over || active.id === over.id || !radios) {
      return;
    }

    const oldIndex = radios.findIndex((radio) => idOf(radio) === active.id);
    const newIndex = radios.findIndex((radio) => idOf(radio) === over.id);

    if (oldIndex !== -1 && newIndex !== -1) {
      const reorderedRadios = arrayMove(radios, oldIndex, newIndex);
      handleReorder(reorderedRadios);
    }
  };

  const handleAddRadio = () => {
    setDialogMode("create");
    setSelectedRadio(undefined);
    setDialogOpen(true);
  };

  const handleEditRadio = (radio: Radio) => {
    setDialogMode("edit");
    setSelectedRadio(radio);
    setDialogOpen(true);
  };

  const handleDeleteRadio = (radio: Radio) => {
    setDeleteConfirm(radio);
  };

  const confirmDelete = () => {
    if (!deleteConfirm?.id) {
      return;
    }

    setIsUpdating(true);
    try {
      deleteRadio(String(deleteConfirm.id));
      toast.success(`Deleted "${deleteConfirm.name}"`);
    } catch (error) {
      toast.error(whyNotSaved(error, "Couldn't delete station"));
    } finally {
      setIsUpdating(false);
      setDeleteConfirm(null);
    }
  };
  const handleCancelDelete = () => {
    setDeleteConfirm(null);
  };

  if (!radios) {
    return <LoadingFallback />;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <SearchField
          aria-label="Filter stations"
          className="min-w-0 flex-1"
          onChange={(event) => setFilter(event.target.value)}
          placeholder={`Filter ${radios.length} stations…`}
          value={filter}
        />
        <Button onClick={handleAddRadio} size="sm" variant="outline">
          <PlusIcon />
          Add station
        </Button>
      </div>
      <div style={{ touchAction: "pan-y" }}>
        <DndContext
          accessibility={{
            announcements: reorderAnnouncements,
            screenReaderInstructions: {
              draggable:
                "To reorder, press Space or Enter, move with the arrow keys, then press Space or Enter again. Escape cancels.",
            },
          }}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
          sensors={sensors}
        >
          <SortableContext
            items={visibleRadios.map(idOf)}
            strategy={verticalListSortingStrategy}
          >
            {visibleRadios.length > 0 ? (
              <div className="divide-y border-y">
                {visibleRadios.map((radio) => (
                  <SortableRadioItem
                    disabled={isUpdating}
                    key={radio.id}
                    onDelete={handleDeleteRadio}
                    onEdit={handleEditRadio}
                    onToggle={handleToggleRadio}
                    radio={radio}
                    sortDisabled={isFiltering}
                  />
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground py-8 text-center text-xs">
                No stations found
              </p>
            )}
          </SortableContext>
        </DndContext>
      </div>

      <RadioDialog
        mode={dialogMode}
        onOpenChange={setDialogOpen}
        open={dialogOpen}
        radio={selectedRadio}
      />

      <ConfirmDeleteDialog
        onCancel={handleCancelDelete}
        onConfirm={confirmDelete}
        radio={deleteConfirm}
      />
    </div>
  );
}

export function LoadingFallback() {
  return (
    <p className="text-muted-foreground py-8 text-center text-xs">Loading…</p>
  );
}
