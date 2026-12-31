import { useEffect, useEffectEvent, useRef } from "react";

import { getMidiControl } from "@/lib/midi";
import {
  createNodeMidiActions,
  nodeMidiSignature,
} from "@/lib/midi/node-midi-actions";
import type { NodeGraph } from "@/lib/node-graph/schema";

type ActionsBinding = ReturnType<
  ReturnType<typeof getMidiControl>["bindActions"]
>;

/**
 * While Node mode is mounted, its node params are MIDI actions and `node:`
 * mappings drive them. The actions follow the patch's shape; a knob turn
 * leaves them alone, since each dispatch reads the patch it edits.
 */
export function useNodeMidi(graph: NodeGraph | null): void {
  const bindingRef = useRef<ActionsBinding | null>(null);
  const bindGraph = useEffectEvent(() => {
    bindingRef.current?.update(graph ? createNodeMidiActions(graph) : []);
  });
  const signature = graph ? nodeMidiSignature(graph) : "";

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- MIDI, which drives the patch while Node is open
  useEffect(() => {
    const control = getMidiControl();
    const deactivate = control.activateNode();
    const binding = control.bindActions();
    bindingRef.current = binding;
    return () => {
      binding.dispose();
      deactivate();
      if (bindingRef.current === binding) {
        bindingRef.current = null;
      }
    };
  }, []);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- MIDI, whose actions are what is in the patch
  useEffect(() => {
    bindGraph();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the signature is the patch's shape; a knob turn changes only the patch
  }, [signature]);
}
