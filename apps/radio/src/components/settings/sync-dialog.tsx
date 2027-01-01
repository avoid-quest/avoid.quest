// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  ScrollArea,
} from "@avoid.quest/ui";
import { PlusIcon, RefreshCwIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";

import { whyNotSaved } from "@/lib/browser-storage";
import {
  addDismissedRadios,
  getAdditionDependencies,
} from "@/lib/collections/radios";
import type { SyncChanges } from "@/lib/collections/radios";

type SyncDialogProps = {
  changes: SyncChanges;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApply: (changes: SyncChanges) => void | Promise<void>;
};

type SyncUpdate = SyncChanges["updates"][number];

function SyncUpdateRow({
  update: { existing, incoming },
  checked,
  onToggle,
}: {
  update: SyncUpdate;
  checked: boolean;
  onToggle: (id: string) => void;
}) {
  const id = useId();
  const handleToggle = () => {
    onToggle(existing.id);
  };

  return (
    <div className="flex items-start gap-3 rounded-lg border p-3">
      <Checkbox checked={checked} id={id} onCheckedChange={handleToggle} />
      <Label className="min-w-0 flex-1 cursor-pointer" htmlFor={id}>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="truncate font-medium">{existing.name}</div>
          <div className="text-muted-foreground text-xs">
            {existing.streamUrl === incoming.streamUrl ? null : (
              <div>Stream URL changed</div>
            )}
            {existing.description === incoming.description ? null : (
              <div>Description updated</div>
            )}
            {existing.logoUrl === incoming.logoUrl ? null : (
              <div>Logo updated</div>
            )}
            {existing.websiteUrl === incoming.websiteUrl ? null : (
              <div>Website URL changed</div>
            )}
          </div>
        </div>
      </Label>
    </div>
  );
}

type SyncAddition = SyncChanges["additions"][number];

function SyncAdditionRow({
  radio,
  requires,
  checked,
  onToggle,
}: {
  radio: SyncAddition;
  requires: SyncUpdate[];
  checked: boolean;
  onToggle: (name: string) => void;
}) {
  const id = useId();
  const handleToggle = () => {
    onToggle(radio.name);
  };

  return (
    <div className="flex items-start gap-3 rounded-lg border p-3">
      <Checkbox checked={checked} id={id} onCheckedChange={handleToggle} />
      <Label className="min-w-0 flex-1 cursor-pointer" htmlFor={id}>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="truncate font-medium">{radio.name}</div>
          {radio.description ? (
            <div className="text-muted-foreground line-clamp-2 text-xs">
              {radio.description}
            </div>
          ) : null}
          {requires.length > 0 ? (
            <div className="text-muted-foreground text-xs">
              Needs the{" "}
              {requires.map(({ existing }) => existing.name).join(", ")} update
            </div>
          ) : null}
        </div>
      </Label>
    </div>
  );
}

function getDescription(changes: SyncChanges) {
  const hasUpdates = changes.updates.length > 0;
  const hasAdditions = changes.additions.length > 0;

  const updated = `${changes.updates.length} updated`;
  const added = `${changes.additions.length} new`;
  if (hasUpdates && hasAdditions) {
    return `${updated}, ${added}`;
  }
  return hasUpdates ? updated : added;
}

/**
 * Remember skipped additions. The library change stands even if this write
 * fails, so the dialog still closes; the stations may just be offered again.
 */
function dismissAdditions(names: string[]): void {
  if (names.length === 0) {
    return;
  }
  try {
    addDismissedRadios(names);
  } catch {
    toast.warning(
      "Couldn't save your skipped stations. They may be offered again."
    );
  }
}

export function SyncDialog({
  changes,
  open,
  onOpenChange,
  onApply,
}: SyncDialogProps) {
  const [isApplying, setIsApplying] = useState(false);
  // Track which items are selected for sync
  const [selectedUpdates, setSelectedUpdates] = useState<Set<string>>(
    new Set(changes.updates.map((u) => u.existing.id))
  );
  const [selectedAdditions, setSelectedAdditions] = useState<Set<string>>(
    new Set(changes.additions.map((a) => a.name))
  );

  // A new station that takes over another station's old stream can only be
  // added with that station's update, so their selections move together.
  const dependencies = getAdditionDependencies(changes);
  const isWaiting = (name: string, updates: Set<string>) =>
    dependencies.get(name)?.some(({ existing }) => !updates.has(existing.id)) ??
    false;

  const toggleUpdate = (id: string) => {
    const next = new Set(selectedUpdates);
    if (next.has(id)) {
      next.delete(id);
      setSelectedAdditions(
        new Set([...selectedAdditions].filter((name) => !isWaiting(name, next)))
      );
    } else {
      next.add(id);
    }
    setSelectedUpdates(next);
  };

  const toggleAddition = (name: string) => {
    const next = new Set(selectedAdditions);
    if (next.has(name)) {
      next.delete(name);
    } else {
      next.add(name);
      const updates = new Set(selectedUpdates);
      for (const { existing } of dependencies.get(name) ?? []) {
        updates.add(existing.id);
      }
      setSelectedUpdates(updates);
    }
    setSelectedAdditions(next);
  };

  // Skipped stations are remembered, except those waiting on a deferred
  // update: they are offered again with it.
  const dismissSkipped = (selected: Set<string>, updates: Set<string>) => {
    dismissAdditions(
      changes.additions
        .filter((a) => !(selected.has(a.name) || isWaiting(a.name, updates)))
        .map((a) => a.name)
    );
  };

  const handleApply = async () => {
    if (isApplying) {
      return;
    }
    setIsApplying(true);
    let isSaved = false;
    try {
      const filteredChanges: SyncChanges = {
        additions: changes.additions.filter((a) =>
          selectedAdditions.has(a.name)
        ),
        // Deletions are auto-applied, not shown in dialog
        deletions: [],
        updates: changes.updates.filter((u) =>
          selectedUpdates.has(u.existing.id)
        ),
      };
      await onApply(filteredChanges);
      isSaved = true;
    } catch (error) {
      toast.error(
        whyNotSaved(error, "Couldn't update stations. Please try again.")
      );
    }
    setIsApplying(false);
    // Only dismiss unselected additions after the library was saved.
    if (isSaved) {
      dismissSkipped(selectedAdditions, selectedUpdates);
      onOpenChange(false);
    }
  };

  const handleSkip = () => {
    // Updates come back on the next launch; additions are remembered as skipped.
    dismissSkipped(new Set(), new Set());
    onOpenChange(false);
  };

  const totalSelected = selectedUpdates.size + selectedAdditions.size;

  return (
    <Dialog
      onOpenChange={(nextOpen) => {
        if (!isApplying) {
          onOpenChange(nextOpen);
        }
      }}
      open={open}
    >
      <DialogContent className="flex flex-col overflow-hidden" size="md">
        <DialogHeader className="mr-8 shrink-0 sm:mr-0">
          <DialogTitle>Station updates</DialogTitle>
          <DialogDescription>{getDescription(changes)}</DialogDescription>
        </DialogHeader>

        <ScrollArea className="min-h-0 flex-1" viewportClassName="mr-4 w-auto">
          <div className="space-y-4 pb-1">
            {changes.updates.length > 0 && (
              <div className="space-y-2">
                <h4 className="flex items-center gap-2 text-sm font-medium">
                  <RefreshCwIcon className="size-4" />
                  Updated stations
                </h4>
                <div className="space-y-2">
                  {changes.updates.map((update) => (
                    <SyncUpdateRow
                      checked={selectedUpdates.has(update.existing.id)}
                      key={update.existing.id}
                      onToggle={toggleUpdate}
                      update={update}
                    />
                  ))}
                </div>
              </div>
            )}

            {changes.additions.length > 0 && (
              <div className="space-y-2">
                <h4 className="flex items-center gap-2 text-sm font-medium">
                  <PlusIcon className="size-4" />
                  New stations
                </h4>
                <div className="space-y-2">
                  {changes.additions.map((radio) => (
                    <SyncAdditionRow
                      checked={selectedAdditions.has(radio.name)}
                      key={radio.name}
                      onToggle={toggleAddition}
                      radio={radio}
                      requires={dependencies.get(radio.name) ?? []}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </ScrollArea>

        <DialogFooter className="shrink-0">
          <Button
            disabled={isApplying}
            onClick={handleSkip}
            size="sm"
            variant="outline"
          >
            Skip
          </Button>
          <Button
            disabled={isApplying || totalSelected === 0}
            onClick={handleApply}
            size="sm"
          >
            {isApplying ? "Applying…" : `Apply (${totalSelected})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
