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

/** By their number, and equal ones by id, as on the first screen. A damaged row may have none. */
export const inOrder = (rows: Iterable<RadioRecord>): RadioRecord[] =>
  [...rows].toSorted(
    (a, b) =>
      (a.order || 0) - (b.order || 0) ||
      // oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- A station that was saved long ago may have a number.
      (String(a.id) < String(b.id) ? -1 : 1)
  );

/** The stations that show, in their order. */
export const useEnabledRadios = () =>
  useRadioRows((rows) => ({
    data: inOrder(rows.values()).filter(({ enabled }) => enabled === true),
    isReady: radiosCollection.status === "ready",
  }));

/** All stations, in their order. */
export const useAllRadios = () =>
  useRadioRows((rows) => ({
    data: inOrder(rows.values()),
    isReady: radiosCollection.status === "ready",
  }));

/** Update a radio. Rejects if it can't be saved; then it is as it was. */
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

/**
 * Delete a radio.
 * If it's a system radio, adds it to the dismissed list to prevent re-prompting.
 */
export function deleteRadio(id: string): void {
  const radio = radiosCollection.state.get(id);
  if (radio?.isSystem) {
    addDismissedRadio(radio.name);
  }
  radiosCollection.delete(id);
}

/**
 * Reorder radios
 */
export function reorderRadios(orderedIds: string[]): void {
  persistRadioOrder(orderedIds).catch(tellNotReordered);
}

const tellNotReordered = (error: unknown): void => {
  captureError(error, { operation: "reorderRadios", surface: "ui" });
  toast.error(whyNotSaved(error, "Couldn't reorder stations"));
};
