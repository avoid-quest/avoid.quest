import { describeEffect } from "@avoid.quest/media/opendaw";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@avoid.quest/ui";
import { LayoutTemplateIcon } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";

import { effectKeywords, PickerList } from "@/components/audio/effect-picker";
import type {
  PickerItem,
  PickerSection,
} from "@/components/audio/effect-picker";
import type { Radio } from "@/lib/audio";
import { isMediaElementSinkIdSupported } from "@/lib/audio/utils";
import { isEffectNodeType } from "@/lib/node-graph/catalogue";
import { swapEffect } from "@/lib/node-graph/graph-edits";
import { isModulationType } from "@/lib/node-graph/modulation-schema";
import {
  commitNodeGraph,
  nodeStore,
  useNodeGraph,
} from "@/lib/node-graph/node-store";
import type { NodeStore } from "@/lib/node-graph/node-store";
import {
  addPaletteNode,
  paletteEntries,
  trackChip,
} from "@/lib/node-graph/palette";
import type { PaletteEntry, PaletteFrom } from "@/lib/node-graph/palette";
import { isNativeNodeType } from "@/lib/node-graph/schema";
import type { NodeGraph, NodeType } from "@/lib/node-graph/schema";
import type { NodeTemplateId } from "@/lib/node-graph/templates";
import type { ValidateOptions } from "@/lib/node-graph/validate";

import { platformSourceIcon } from "../platform-source-icon";
import { formatLocation } from "../station-row";
import { CONTROL_NODE_WIDTH } from "./control-node";
import { effectNodeWidth } from "./effect-node";
import { MERGE_WIDTH_PX } from "./merge-node";
import { nativeNodeWidth } from "./native-strip-nodes";
import { nodeIcon } from "./node-icons";
import { useNodeDevices } from "./use-node-devices";

export type PaletteRequest = {
  available?: { graph: NodeGraph; entries: readonly PaletteEntry[] };
  position?: { x: number; y: number };
  from?: PaletteFrom | null;
  edge?: "left" | "right";
  drop?: { x: number; y: number };
  into?: string | null;
  swap?: string | null;
};

const STATION_WIDTH = 240;

function drawnWidth(type: NodeType): number {
  if (isModulationType(type)) {
    return CONTROL_NODE_WIDTH;
  }
  if (isEffectNodeType(type)) {
    return effectNodeWidth(type);
  }
  if (isNativeNodeType(type)) {
    return nativeNodeWidth(type);
  }
  if (type === "merge") {
    return MERGE_WIDTH_PX;
  }
  return STATION_WIDTH;
}

const SHORTCUT_IGNORED_TARGETS =
  "input, textarea, select, [contenteditable=true], [role=menu], [role=listbox], [role=dialog], [role=alertdialog]";

export function isShortcutIgnored(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest(SHORTCUT_IGNORED_TARGETS) !== null)
  );
}

const CANVAS_KEY_IGNORED_CONTROLS =
  "button, a[href], [role=button], [role=slider], [role=menuitem], [role=switch], [role=checkbox]";

export function isCanvasKey(
  target: EventTarget | null,
  canvas: HTMLElement | null
): boolean {
  return (
    !(
      isShortcutIgnored(target) ||
      (target instanceof HTMLElement &&
        target.closest(CANVAS_KEY_IGNORED_CONTROLS) !== null)
    ) &&
    (target === document.body ||
      (target instanceof Node && canvas?.contains(target) === true))
  );
}

export function usePaletteShortcut(onOpen: () => void) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the / key, from anywhere on the page
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.defaultPrevented ||
        isShortcutIgnored(event.target)
      ) {
        return;
      }
      event.preventDefault();
      onOpen();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onOpen]);
}

const NODE_DESCRIPTIONS: Partial<Record<NodeType, string>> = {
  AudioEffectComposite:
    "Parallel copies, each through its own FX. Or select two FX and press P",
  crossfade: "From A to B with one fader",
  deviceIn: "A mic or line-in; pick its device on it",
  deviceOut: "Another output beside Speakers; pick its device on it",
  file: "A local file, or an MP3, M3U or PLS link",
  filter: "The station's own low- or high-pass, right after it",
  FrequencySplit: "Lows, mids and highs down their own branches",
  gain: "A level trim on the path, up to +12 dB",
  merge: "Joins a split's branches back into one",
  MidSideComposite: "The middle and the sides down their own branches",
  pan: "The station's own panner, right after it",
  platform: "Search every platform, or paste a link",
  speakers: "The main output",
  station: "An empty slot; pick its station from its search",
  StereoComposite: "Left and right down their own branches",
};

const SECTION_TITLES = {
  fx: "FX",
  modulators: "Modulators",
  outputs: "Outputs",
  routing: "Routing",
  sources: "Sources",
  templates: "Replace patch with a template",
} as const;

type PaletteItem = PickerItem & { entry: PaletteEntry };

function toItem(entry: PaletteEntry): PaletteItem {
  if (entry.kind === "template") {
    return {
      description: entry.description,
      entry,
      icon: LayoutTemplateIcon,
      id: entry.id,
      name: entry.name,
    };
  }
  if (isEffectNodeType(entry.type)) {
    const metadata = describeEffect(entry.type);
    return {
      description: NODE_DESCRIPTIONS[entry.type] ?? metadata.description,
      entry,
      icon: nodeIcon(entry.type),
      id: entry.id,
      keywords: effectKeywords(metadata),
      name: entry.name,
    };
  }
  if (entry.searchPlatform) {
    const chip = trackChip(entry.searchPlatform);
    return {
      description: `Track: ${chip.description}`,
      entry,
      icon: platformSourceIcon(chip.icon),
      iconColor: chip.color,
      id: entry.id,
      name: entry.name,
    };
  }
  let description = NODE_DESCRIPTIONS[entry.type];
  if (entry.radio) {
    description =
      formatLocation(entry.radio.placeTitle, entry.radio.countryTitle) ||
      "Station";
  } else if (entry.device?.capture === "display") {
    description = "Share audio from another browser tab";
  } else if (entry.device) {
    description = entry.type === "deviceIn" ? "Audio input" : "Output device";
  }
  return {
    description,
    entry,
    icon: nodeIcon(entry.type),
    id: entry.id,
    name: entry.name,
  };
}

function toSections(
  entries: readonly PaletteEntry[]
): PickerSection<PaletteItem>[] {
  return (
    ["sources", "fx", "modulators", "routing", "outputs", "templates"] as const
  )
    .map((section) => ({
      items: entries.filter((entry) => entry.section === section).map(toItem),
      title: SECTION_TITLES[section],
    }))
    .filter((section) => section.items.length > 0);
}

type NodePaletteProps = {
  request: PaletteRequest | null;
  onClose: () => void;
  radios: readonly Radio[];
  onLoadTemplate: (template: NodeTemplateId) => void;
  onAdded?: (nodeId: string, request: PaletteRequest) => void;
  isPhone?: boolean;
  validateOptions?: ValidateOptions;
  store?: NodeStore;
};

function paletteCopy(request: PaletteRequest | null) {
  if (request?.swap) {
    return {
      description: "Cables stay. Enter swaps to the first match.",
      empty: "No effects found. Try a different search term.",
      placeholder: "Search effects…",
      title: "Swap effect",
    };
  }
  if (request?.into) {
    return {
      description: "Type to search. Enter inserts the first match.",
      empty: "Nothing here goes into this cable yet.",
      placeholder: "Search nodes…",
      title: "Insert into this cable",
    };
  }
  if (request?.from) {
    return {
      description: "Type to search. Enter adds the first match.",
      empty: "Nothing here takes this cable yet.",
      placeholder: "Search nodes and stations…",
      title: "Add a node to this cable",
    };
  }
  return {
    description: "Type to search. Enter adds the first match.",
    empty: "No nodes found. Try a different search term.",
    placeholder: "Search nodes and stations…",
    title: "Add node",
  };
}

export function NodePalette({
  request,
  onClose,
  radios,
  onLoadTemplate,
  onAdded,
  isPhone = false,
  validateOptions,
  store = nodeStore,
}: NodePaletteProps) {
  const graph = useNodeGraph(store);
  const open = request !== null && graph !== null;
  const devices = useNodeDevices({ enabled: open });
  const from = request?.from ?? null;
  const into = request?.into ?? null;
  const swap = request?.swap ?? null;
  const sections =
    open && graph
      ? toSections(
          paletteEntries(graph, {
            ...validateOptions,
            availableEntries:
              request?.available?.graph === graph
                ? request.available.entries
                : undefined,
            devices: { inputs: devices.inputs, outputs: devices.outputs },
            from,
            into,
            radios,
            sinkSelection: isMediaElementSinkIdSupported(),
            swap,
          })
        )
      : [];

  const handleSelect = ({ entry }: PaletteItem) => {
    const current = request ?? {};
    onClose();
    if (entry.kind === "template") {
      onLoadTemplate(entry.template);
      return;
    }
    const { swap: swapped } = current;
    if (swapped) {
      const { type } = entry;
      if (isEffectNodeType(type)) {
        commitNodeGraph(
          (latest) => swapEffect(latest, swapped, type),
          store,
          "snapshot"
        );
      }
      return;
    }
    let added: string | null = null;
    let refused: string | undefined;
    commitNodeGraph(
      (latest) => {
        const { edge, position } = current;
        const result = addPaletteNode(latest, entry, {
          ...validateOptions,
          from: current.from,
          into: current.into,
          position:
            position && edge === "right"
              ? { ...position, x: position.x - drawnWidth(entry.type) }
              : position,
        });
        added = result.nodeId;
        refused = result.message;
        return result.graph;
      },
      store,
      "snapshot"
    );
    if (refused) {
      toast(refused);
    }
    if (added) {
      onAdded?.(added, current);
    }
  };
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      onClose();
    }
  };

  const { description, empty, placeholder, title } = paletteCopy(request);
  const body = (
    <PickerList
      emptyText={empty}
      onSelect={handleSelect}
      placeholder={placeholder}
      sections={sections}
    />
  );

  if (isPhone) {
    return (
      <Drawer onOpenChange={handleOpenChange} open={open} showSwipeHandle>
        <DrawerContent>
          <DrawerHeader className="mb-2">
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription className="sr-only">
              {description}
            </DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">{body}</div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent className="flex flex-col overflow-hidden" size="3xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">
            {description}
          </DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  );
}
