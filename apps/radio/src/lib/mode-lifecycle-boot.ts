import { toast } from "sonner";

import { preloadRadioMode } from "@/components/radio/radio-mode-loader";

import type { ModeLifecycleRequests } from "./mode-lifecycle-requests";
import type { PlayerMode } from "./normalize-player-mode";
import { modeTransitionStore } from "./player/current";
import { reportLoadFailure } from "./report-failure";

export const modeLabels: Record<PlayerMode, string> = {
  dj: "DJ mode",
  node: "Node mode",
  single: "Single mode",
};

export async function loadModeOrTell(
  mode: PlayerMode,
  tryAgain: () => void
): Promise<ModeLifecycleRequests | undefined> {
  try {
    const { requests } = await preloadRadioMode(mode);
    return requests;
  } catch (error) {
    reportLoadFailure(error, modeLabels[mode]);
    toast.error(`Couldn't load ${modeLabels[mode]}`, {
      action: { label: "Try again", onClick: tryAgain },
      description:
        "Check your connection. If it still won't load, reload the page.",
      duration: 10_000,
    });
    return undefined;
  }
}

export async function startMode(mode: PlayerMode): Promise<void> {
  const requests = await loadModeOrTell(mode, () => void startMode(mode));
  await requests?.synchronizeMode(mode).catch(() => undefined);
}

const hasAModeStarted = () => {
  const { error, phase } = modeTransitionStore.state;
  return phase !== "inactive" || error !== null;
};

export async function followSavedMode(mode: PlayerMode): Promise<void> {
  if (hasAModeStarted()) {
    await startMode(mode);
  }
}
