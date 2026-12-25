/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { Button } from "@avoid.quest/ui";
import { CableIcon, MaximizeIcon, PlusIcon, UnplugIcon } from "lucide-react";

import { removeEdges } from "@/lib/node-graph/graph-edits";
import { commitNodeGraph, useNodeSelection } from "@/lib/node-graph/node-store";

import { Panel } from "./flow-adapter";

const BUTTON = "bg-popover size-11 shadow-md";

/**
 * On the glass over a phone's canvas: what one can do with the cable tapped,
 * and the way back to the whole patch.
 */
export function PhonePanels({
  onInsertInto,
  onRewire,
  onShowAll,
}: {
  onInsertInto: (edgeId: string) => void;
  onRewire?: (edgeId: string) => void;
  onShowAll: (() => void) | null;
}) {
  const { edges } = useNodeSelection();
  const [edge] = edges;
  if (edge) {
    return (
      <Panel className="flex gap-2" position="bottom-center">
        <Button
          aria-label="Add into cable"
          className={BUTTON}
          onClick={() => onInsertInto(edge)}
          variant="outline"
        >
          <PlusIcon className="size-5" />
        </Button>
        <Button
          aria-label="Rewire selected cable"
          className={BUTTON}
          onClick={() => onRewire?.(edge)}
          variant="outline"
        >
          <CableIcon className="size-5" />
        </Button>
        <Button
          aria-label="Unplug cable"
          className={BUTTON}
          onClick={() =>
            commitNodeGraph(
              (graph) => removeEdges(graph, edges),
              undefined,
              "snapshot"
            )
          }
          variant="outline"
        >
          <UnplugIcon className="text-destructive size-5" />
        </Button>
      </Panel>
    );
  }
  return onShowAll ? (
    <Panel position="bottom-right">
      <Button
        aria-label="Show the whole patch"
        className={BUTTON}
        onClick={onShowAll}
        variant="outline"
      >
        <MaximizeIcon className="size-5" />
      </Button>
    </Panel>
  ) : null;
}
