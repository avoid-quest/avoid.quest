import { createContext, useContext } from "react";

import type { Radio } from "@/lib/audio";

import type { NodeRadioManagement } from "./use-node-radio-management";

export type NodeActions = Pick<
  NodeRadioManagement,
  | "fillSource"
  | "fillStation"
  | "fillStationFromUrl"
  | "handleDeleteRadio"
  | "handleEditRadio"
  | "handleSaveSessionRadio"
  | "handleToggleRadio"
  | "saveDiscoveredStation"
  | "selectDiscoveredForStation"
> & {
  radios: Radio[];
  removeNode: (nodeId: string) => void;
  swapEffect: (nodeId: string) => void;
  inspectNode: (nodeId: string) => void;
  revealNode: (nodeId: string) => void;
};

const NodeActionsContext = createContext<NodeActions | null>(null);

export const NodeActionsProvider = NodeActionsContext.Provider;

export function useNodeActions(): NodeActions {
  const actions = useContext(NodeActionsContext);
  if (!actions) {
    throw new Error("useNodeActions must be used inside NodeActionsProvider");
  }
  return actions;
}
