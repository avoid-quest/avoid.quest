/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useCloseOnBack,
} from "@avoid.quest/ui";
import { useState } from "react";

import { nodeLabel } from "@/lib/node-graph/describe";
import { connectNodes } from "@/lib/node-graph/graph-edits";
import {
  commitNodeGraph,
  nodeStore,
  useNodeGraph,
} from "@/lib/node-graph/node-store";
import type { NodeStore } from "@/lib/node-graph/node-store";
import { connectPorts } from "@/lib/node-graph/palette";
import type { ValidateOptions } from "@/lib/node-graph/validate";
import { ignoreToastDismiss } from "@/lib/toast-layer";

import { EmptyHint } from "../empty-hint";

type ConnectDialogProps = {
  /** The focused node the dialog connects from; null while closed. */
  nodeId: string | null;
  onClose: () => void;
  validateOptions?: ValidateOptions;
  store?: NodeStore;
};

/**
 * Keyboard connecting, which React Flow lacks: pick one of this node's
 * ports, then a port elsewhere its cable can reach. Both lists hold only
 * what `validateConnection` accepts, so every choice connects.
 */
export function ConnectDialog({
  nodeId,

  onClose,
  validateOptions,
  store = nodeStore,
}: ConnectDialogProps) {
  const graph = useNodeGraph(store);
  const [portHandle, setPortHandle] = useState<string | null>(null);
  const [targetKey, setTargetKey] = useState<string | null>(null);
  const node = graph?.nodes.find((entry) => entry.id === nodeId);
  const ports =
    graph && node ? connectPorts(graph, node.id, validateOptions) : [];
  // The first port is chosen until another is; a stale pick falls back too.
  const port =
    ports.find((entry) => entry.handle === portHandle) ?? ports[0] ?? null;
  const target =
    port?.targets.find((entry) => entry.key === targetKey) ??
    (port?.targets.length === 1 ? port.targets[0] : undefined);
  const name = nodeLabel(node);

  const close = () => {
    setPortHandle(null);
    setTargetKey(null);
    onClose();
  };
  useCloseOnBack(Boolean(node), close);
  const handleOpenChange = ignoreToastDismiss((open: boolean) => {
    if (!open) {
      close();
    }
  });
  const handlePortChange = (handle: string | null) => {
    if (handle !== null) {
      setPortHandle(handle);
      setTargetKey(null);
    }
  };
  const handleConnect = (event: React.FormEvent) => {
    event.preventDefault();
    if (!target) {
      return;
    }
    commitNodeGraph(
      (current) => connectNodes(current, target.connection),
      store,
      "snapshot"
    );
    close();
  };

  return (
    <Dialog onOpenChange={handleOpenChange} open={Boolean(node)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Connect {name}</DialogTitle>
          <DialogDescription>
            Pick one of its ports, then where the cable goes.
          </DialogDescription>
        </DialogHeader>
        {port ? (
          <form className="space-y-4" onSubmit={handleConnect}>
            <div className="grid gap-2">
              <Label className="text-xs" htmlFor="node-connect-port">
                Port
              </Label>
              <Select
                items={ports.map((entry) => ({
                  label: entry.label,
                  value: entry.handle,
                }))}
                onValueChange={handlePortChange}
                value={port.handle}
              >
                <SelectTrigger
                  aria-label={`${name} port`}
                  className="w-full"
                  id="node-connect-port"
                  size="sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ports.map((entry) => (
                    <SelectItem key={entry.handle} value={entry.handle}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label className="text-xs" htmlFor="node-connect-target">
                Connect to
              </Label>
              <Select
                items={port.targets.map((entry) => ({
                  label: entry.label,
                  value: entry.key,
                }))}
                onValueChange={setTargetKey}
                value={target?.key ?? null}
              >
                <SelectTrigger
                  aria-label="Connect to"
                  className="w-full"
                  id="node-connect-target"
                  size="sm"
                >
                  <SelectValue placeholder="Choose a port" />
                </SelectTrigger>
                <SelectContent>
                  {port.targets.map((entry) => (
                    <SelectItem key={entry.key} value={entry.key}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button onClick={close} size="sm" type="button" variant="ghost">
                Cancel
              </Button>
              <Button disabled={!target} size="sm" type="submit">
                Connect
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <EmptyHint>Nothing can take a new cable from {name}.</EmptyHint>
        )}
      </DialogContent>
    </Dialog>
  );
}
