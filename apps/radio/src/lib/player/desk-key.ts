import { getBrowserStorage } from "@/lib/browser-storage";

export const DESK_KEY = "radio-dj-desk";
export const forgetDesk = (): void =>
  getBrowserStorage("sessionStorage")?.removeItem(DESK_KEY);
