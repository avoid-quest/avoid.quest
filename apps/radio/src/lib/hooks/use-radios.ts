import { captureError } from "@avoid.quest/error";
import { toast } from "sonner";

import { whyNotSaved } from "@/lib/browser-storage";
import {
  addDismissedRadio,
  reorderRadios as persistRadioOrder,
  radiosCollection,
} from "@/lib/collections/radios";
import type { RadioRecord } from "@/lib/collections/radios";

import { createCollectionSelector } from "./collection-selector";

const useRadioRows = createCollectionSelector(radiosCollection);

export const inOrder = (rows: Iterable<RadioRecord>): RadioRecord[] =>
  [...rows].toSorted(
    (a, b) =>
      (a.order || 0) - (b.order || 0) ||
      // oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- A station that was saved long ago may have a number.
      (String(a.id) < String(b.id) ? -1 : 1)
  );

export const useEnabledRadios = () =>
  useRadioRows((rows) => ({
    data: inOrder(rows.values()).filter(({ enabled }) => enabled === true),
    isReady: radiosCollection.status === "ready",
  }));

export const useAllRadios = () =>
  useRadioRows((rows) => ({
    data: inOrder(rows.values()),
    isReady: radiosCollection.status === "ready",
  }));

export async function updateRadio(
  id: string,
  updates: Partial<Omit<RadioRecord, "id">>
): Promise<void> {
  await radiosCollection
    .update(id, (draft) => {
      Object.assign(draft, updates);
    })
    .when("settled");
}

export function deleteRadio(id: string): void {
  const radio = radiosCollection.state.get(id);
  if (radio?.isSystem) {
    addDismissedRadio(radio.name);
  }
  radiosCollection.delete(id);
}

export function reorderRadios(orderedIds: string[]): void {
  persistRadioOrder(orderedIds).catch(tellNotReordered);
}

const tellNotReordered = (error: unknown): void => {
  captureError(error, { operation: "reorderRadios", surface: "ui" });
  toast.error(whyNotSaved(error, "Couldn't reorder stations"));
};
