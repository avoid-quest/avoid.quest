import { useEffect, useSyncExternalStore } from "react";

import { getMidiControl, preloadMidiRuntime } from "@/lib/midi";
import type { MidiControlSnapshot } from "@/lib/midi";
import { reportFirstFailureOf } from "@/lib/report-failure";

export function useMidiControlSnapshot(): MidiControlSnapshot {
  const control = getMidiControl();
  return useSyncExternalStore(
    control.subscribe,
    control.getSnapshot,
    control.getSnapshot
  );
}

export function useMidi(): void {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- MIDI, which drives the decks while DJ is open
  useEffect(() => {
    preloadMidiRuntime().catch(reportFirstFailureOf("loadMidi"));
    return getMidiControl().activateDj();
  }, []);
}
