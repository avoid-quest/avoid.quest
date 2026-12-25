/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@avoid.quest/ui";
import { useStore } from "@tanstack/react-store";
import {
  AlignJustifyIcon,
  CableIcon,
  ChevronDownIcon,
  EllipsisIcon,
  LayoutTemplateIcon,
  PlusIcon,
  Redo2Icon,
  Undo2Icon,
} from "lucide-react";
import { useEffect } from "react";

import {
  commitNodeGraph,
  nodeStore,
  redoNodeGraph,
  undoNodeGraph,
  useNodeHistory,
} from "@/lib/node-graph/node-store";
import type { NodeStore } from "@/lib/node-graph/node-store";
import { PALETTE_TEMPLATES } from "@/lib/node-graph/palette";
import type { NodeTemplateId } from "@/lib/node-graph/templates";

import { isArranged, withoutArrangement } from "./phone-layout";

/** Patch shortcuts also work on non-text controls in the phone inspector. */
function ignoresUndo(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (
    target.isContentEditable ||
    target.closest(
      "input, textarea, select, [contenteditable=true], [role=menu], [role=listbox], [role=alertdialog]"
    )
  ) {
    return true;
  }
  const dialog = target.closest('[role="dialog"]');
  return dialog !== null && !dialog.hasAttribute("data-node-inspector");
}

/**
 * Cmd+Z undoes a patch edit and Shift+Cmd+Z redoes it (Ctrl elsewhere).
 * Fields keep their own text undo.
 */
export function useUndoShortcuts(store: NodeStore = nodeStore) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "z" ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.defaultPrevented ||
        ignoresUndo(event.target)
      ) {
        return;
      }
      event.preventDefault();
      if (event.shiftKey) {
        redoNodeGraph(store);
      } else {
        undoNodeGraph(store);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [store]);
}

/**
 * Patch editing beside the search bar: + Add (the palette, also on `/`),
 * the Templates menu, and Undo / Redo.
 */
export function NodeToolbar({
  onAdd,
  onLoadTemplate,
  onRewire,
  isPhone = false,
  store = nodeStore,
}: {
  onAdd: () => void;
  onLoadTemplate: (template: NodeTemplateId) => void;
  onRewire?: (edgeId: string) => void;
  isPhone?: boolean;
  store?: NodeStore;
}) {
  const { canRedo, canUndo } = useNodeHistory(store);
  const edgeId = useStore(store, (state) =>
    state.selection.edges.length === 1 ? state.selection.edges[0] : null
  );
  const canTidy = useStore(
    store,
    ({ graph }) => isPhone && graph !== null && isArranged(graph)
  );
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        aria-keyshortcuts="/"
        onClick={onAdd}
        size="sm"
        title="Add a node (/)"
        variant="outline"
      >
        <PlusIcon />
        <span className="max-sm:sr-only">Add</span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={isPhone ? "Patch actions" : undefined}
              size="sm"
              variant="ghost"
            />
          }
        >
          {isPhone ? (
            <EllipsisIcon />
          ) : (
            <>
              <LayoutTemplateIcon className="sm:hidden" />
              <span className="max-sm:sr-only">Templates</span>
              <ChevronDownIcon className="max-sm:hidden" />
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align={isPhone ? "end" : "start"} className="w-64">
          {isPhone ? (
            <>
              <DropdownMenuItem
                disabled={!canUndo}
                onClick={() => undoNodeGraph(store)}
              >
                <Undo2Icon /> Undo
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!canRedo}
                onClick={() => redoNodeGraph(store)}
              >
                <Redo2Icon /> Redo
              </DropdownMenuItem>
              {canTidy ? (
                <DropdownMenuItem
                  onClick={() =>
                    commitNodeGraph(withoutArrangement, store, "snapshot")
                  }
                >
                  <AlignJustifyIcon /> Tidy up
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuGroup>
            <DropdownMenuLabel>Replace this patch with</DropdownMenuLabel>
            {PALETTE_TEMPLATES.map((template) => (
              <DropdownMenuItem
                className="flex-col items-start gap-0.5"
                key={template.id}
                onClick={() => onLoadTemplate(template.template)}
              >
                <span className="text-sm">{template.name}</span>
                <span className="text-muted-foreground text-xs">
                  {template.description}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {edgeId && onRewire && !isPhone ? (
        <Button
          aria-label="Rewire selected cable"
          onClick={() => onRewire(edgeId)}
          size="icon"
          title="Rewire selected cable"
          variant="outline"
        >
          <CableIcon />
        </Button>
      ) : null}
      {isPhone ? null : (
        <Button
          aria-keyshortcuts="Meta+Z Control+Z"
          aria-label="Undo"
          className="text-muted-foreground"
          disabled={!canUndo}
          onClick={() => undoNodeGraph(store)}
          size="icon"
          title="Undo (⌘Z)"
          variant="ghost"
        >
          <Undo2Icon />
        </Button>
      )}
      {isPhone ? null : (
        <Button
          aria-keyshortcuts="Shift+Meta+Z Shift+Control+Z"
          aria-label="Redo"
          className="text-muted-foreground"
          disabled={!canRedo}
          onClick={() => redoNodeGraph(store)}
          size="icon"
          title="Redo (⇧⌘Z)"
          variant="ghost"
        >
          <Redo2Icon />
        </Button>
      )}
    </div>
  );
}
