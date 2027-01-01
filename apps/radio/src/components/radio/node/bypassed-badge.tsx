import { cn } from "@avoid.quest/ui";
import { useSelector } from "@tanstack/react-store";
import { toast } from "sonner";

import { nodeBypasses } from "@/lib/node-playback";
import type { NodeBypassStore } from "@/lib/node-playback";

import { INTERACTIVE, keepControlKeys } from "./module-frame";

export function BypassedLabel({
  why,
  className,
}: {
  why: string;
  className?: string;
}) {
  return (
    <button
      className={cn(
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
      bypassed
    </button>
  );
}

export function BypassedBadge({
  nodeId,
  className,
  store = nodeBypasses,
}: {
  nodeId: string;
  className?: string;
  store?: NodeBypassStore;
}) {
  const why = useSelector(store, (state) => state[nodeId]);
  return why ? <BypassedLabel className={className} why={why} /> : null;
}
