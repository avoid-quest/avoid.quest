import type { PlayerMode } from "./normalize-player-mode";

/** The scripts that each mode opens with. The build fills it in: see `opening-files.ts` beside `vite.config.ts`. */
export const openingFiles: Partial<Record<PlayerMode, readonly string[]>> = {};
