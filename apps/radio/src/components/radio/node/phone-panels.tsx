/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { Button } from "@avoid.quest/ui";
import { MaximizeIcon } from "lucide-react";

import { Panel } from "./flow-adapter";

const BUTTON = "bg-popover size-11 shadow-md";

/** On the glass over a phone's canvas: the way back to the whole patch. */
export function PhonePanels({ onShowAll }: { onShowAll: (() => void) | null }) {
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
