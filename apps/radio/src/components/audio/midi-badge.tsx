/**
 * Small dot indicating a MIDI mapping exists for a control.
 */

export function MidiBadge() {
  return (
    <span className="bg-primary ring-background pointer-events-none absolute top-0 right-0 z-10 size-2 rounded-full ring-2" />
  );
}
