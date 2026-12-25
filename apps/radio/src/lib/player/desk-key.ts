import { getBrowserStorage } from "@/lib/browser-storage";

/** Where a tab keeps its decks. */
export const DESK_KEY = "radio-dj-desk";
export const forgetDesk = (): void =>
  getBrowserStorage("sessionStorage")?.removeItem(DESK_KEY);
