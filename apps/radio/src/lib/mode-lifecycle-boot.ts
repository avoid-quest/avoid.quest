import { AppError, captureError } from "@avoid.quest/error";
import { Store } from "@tanstack/react-store";
import { toast } from "sonner";

import { preloadRadioMode } from "@/components/radio/radio-mode-loader";
import { getSettings, waitForSettings } from "@/lib/collections/settings";

import type { ModeTransitionSnapshot } from "./mode-lifecycle-manager";
import type { ModeLifecycleRequests } from "./mode-lifecycle-requests";
import { normalizePlayerMode } from "./normalize-player-mode";
import type { PlayerMode } from "./normalize-player-mode";
import { modeTransitionStore } from "./player/current";
import { reportLoadFailure } from "./report-failure";

export const modeLabels: Record<PlayerMode, string> = {
  dj: "DJ mode",
  node: "Node mode",
  single: "Single mode",
};

type ModeWish = {
  failure: { hint?: string; tries: number } | null;
  isChosen: boolean;
  isPending: boolean;
  mode: PlayerMode | null;
};

const NO_WISH: ModeWish = {
  failure: null,
  isChosen: false,
  isPending: false,
  mode: null,
};
export const modeWishStore = new Store<ModeWish>(NO_WISH);

export const isModeLocked = (
  { isChosen, isPending }: ModeWish,
  { currentMode, phase }: ModeTransitionSnapshot
): boolean =>
  (isChosen && isPending) || (currentMode !== null && phase !== "active");

let message: number | string | undefined;
function replaceMessage(next?: number | string): void {
  if (message !== undefined) {
    toast.dismiss(message);
  }
  message = next;
}

function wishFor(wish: Pick<ModeWish, "failure" | "isChosen" | "mode">) {
  replaceMessage();
  const pending = { ...wish, isPending: true };
  modeWishStore.setState(() => pending);
  return pending;
}

async function load(
  mode: PlayerMode
): Promise<{ requests: ModeLifecycleRequests } | { error: unknown }> {
  try {
    return { requests: await preloadRadioMode(mode) };
  } catch (error) {
    return { error };
  }
}

function report(error: unknown, mode: PlayerMode): string | undefined {
  if (error instanceof AppError) {
    captureError(error, {
      operation: "loadMode",
      surface: "ui",
      tags: { mode },
    });
    return `${error.safeMessage}.`;
  }
  reportLoadFailure(error, modeLabels[mode]);
  return undefined;
}

function tellNotLoaded(
  mode: PlayerMode,
  hint = "Check your connection. If it still won't load, reload the page."
): void {
  replaceMessage(
    toast.error(`Couldn't load ${modeLabels[mode]}`, {
      // oxlint-disable-next-line no-use-before-define -- To try again is to choose again, and that can fail again.
      action: { label: "Try again", onClick: () => void chooseMode(mode) },
      description: hint,
      duration: 10_000,
    })
  );
}

async function openMode(
  mode: PlayerMode,
  failure: ModeWish["failure"] = null
): Promise<void> {
  const wish = wishFor({ failure, isChosen: false, mode });
  const loaded = await load(mode);
  if (modeWishStore.state !== wish) {
    return;
  }
  const settled = { ...wish, failure: null, isPending: false };
  if ("error" in loaded) {
    const hint = report(loaded.error, mode);
    const isNothingOn = modeTransitionStore.state.phase === "inactive";
    if (isNothingOn) {
      const tries = (failure?.tries ?? 0) + 1;
      modeWishStore.setState(() => ({ ...settled, failure: { hint, tries } }));
      return;
    }
    tellNotLoaded(mode, hint);
  } else {
    await loaded.requests.synchronizeMode(mode).catch(() => undefined);
  }
  modeWishStore.setState((now) => (now === wish ? settled : now));
}

export async function retryMode(): Promise<void> {
  const { failure, mode } = modeWishStore.state;
  if (mode) {
    await openMode(mode, failure);
  }
}

export async function followSavedMode(mode: PlayerMode): Promise<void> {
  const wish = modeWishStore.state;
  if (wish.mode !== mode && !(wish.isChosen && wish.isPending)) {
    await openMode(mode);
  }
}

async function goBackTo(wish: ModeWish, tell: () => void): Promise<void> {
  modeWishStore.setState(() => (wish.isPending ? NO_WISH : wish));
  const settings = getSettings();
  const following =
    settings && followSavedMode(normalizePlayerMode(settings.player.mode));
  tell();
  await following;
}

export async function chooseMode(mode: PlayerMode): Promise<void> {
  const before = modeWishStore.state;
  if (isModeLocked(before, modeTransitionStore.state)) {
    return;
  }
  const wish = wishFor({ failure: null, isChosen: true, mode });
  const loaded = await load(mode);
  if ("error" in loaded) {
    const hint = report(loaded.error, mode);
    await goBackTo(before, () => tellNotLoaded(mode, hint));
    return;
  }
  try {
    if (!getSettings()) {
      await waitForSettings();
    }
    await loaded.requests.requestMode(mode);
    modeWishStore.setState(() => ({ ...wish, isPending: false }));
  } catch {
    await goBackTo(before, () =>
      replaceMessage(toast.error("Couldn't switch mode"))
    );
  }
}
