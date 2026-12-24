import { cn } from "@avoid.quest/ui";
import { useStore } from "@tanstack/react-store";
import { toast } from "sonner";

import { describeFallback } from "@/lib/audio/dsp/effects/effects-fallback";
import { nodeBackendBadges } from "@/lib/node-playback";
import type {
  BackendBadge as BackendBadgeValue,
  NodeBackendBadgeStore,
} from "@/lib/node-playback";

import { INTERACTIVE, keepControlKeys } from "./module-frame";

const reasonOf = (badge: BackendBadgeValue): string =>
  badge.kind === "bypassed"
    ? (badge.why ??
      "Effects bypassed: the effects engine couldn't start, so this lane plays dry")
    : `Runs on the compatibility effects engine${badge.cause ? ` because ${describeFallback(badge.cause)}` : ""}`;

/** A lowercase sans tag, `compat` or `bypassed`, titled with why; a finger opens no title, so a tap says it too. */
export function BackendBadgeLabel({
  badge,
  className,
}: {
  badge: BackendBadgeValue;
  className?: string;
}) {
  const why = reasonOf(badge);
  return (
    <button
      className={cn(
        // Taller for a finger than it looks.
        "text-2xs relative inline-flex shrink-0 rounded px-1 py-0.5 leading-none font-medium after:absolute after:-inset-x-1 after:-inset-y-2",
        INTERACTIVE,
        badge.kind === "bypassed"
          ? "bg-destructive/10 text-destructive"
          : "bg-muted text-muted-foreground",
        className
      )}
      onClick={() => toast(why)}
      onKeyDown={keepControlKeys}
      title={why}
      type="button"
    >
      {badge.kind}
    </button>
  );
}

/**
 * A node's or a lane's backend badge, as node playback publishes it: the
 * compile estimate until the effects controller reports, then its outcome.
 * Nothing while the lane runs as planned.
 */
export function BackendBadge({
  nodeId,
  className,
  store = nodeBackendBadges,
}: {
  nodeId: string;
  className?: string;
  store?: NodeBackendBadgeStore;
}) {
  const badge = useStore(store, (state) => state[nodeId] ?? null);
  return badge ? (
    <BackendBadgeLabel badge={badge} className={className} />
  ) : null;
}
