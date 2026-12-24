import type { Radio } from "@/lib/audio";
import {
  getSessionRadios,
  sessionRadiosCollection,
} from "@/lib/collections/session-radios";

import { createCollectionSelector } from "./collection-selector";

export {
  addSessionRadio,
  getSessionRadios,
  isSessionRadio,
  removeSessionRadio,
  sessionRadiosCollection,
} from "@/lib/collections/session-radios";

const useSessionRows = createCollectionSelector(sessionRadiosCollection);

/** The stations that aren't saved, newest first. */
export const useSessionRadios = (): Radio[] => useSessionRows(getSessionRadios);
