import { cn } from "@avoid.quest/ui";
import { useStore } from "@tanstack/react-store";
import { toast } from "sonner";

import { nodeBackendBadges } from "@/lib/node-playback";
import type {
  BackendBadge as BackendBadgeValue,
  NodeBackendBadgeStore,
} from "@/lib/node-playback";

import { INTERACTIVE, keepControlKeys } from "./module-frame";

/** A lowercase sans tag, `bypassed`, titled with why; a finger opens no title, so a tap says it too. */
export function BackendBadgeLabel({
  badge,
  className,
}: {
  badge: BackendBadgeValue;
  className?: string;
}) {
  const why =
    badge.why ??
    "Effects bypassed: the effects engine couldn't start, so this lane plays dry";
  return (
    <button
      className={cn(
        // Taller for a finger than it looks.
        "text-2xs relative inline-flex shrink-0 rounded px-1 py-0.5 leading-none font-medium after:absolute after:-inset-x-1 after:-inset-y-2",
        INTERACTIVE,
        "bg-destructive/10 text-destructive",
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
 * A node's or a lane's backend badge, as node playback publishes it.
 * Nothing while its effects run.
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
