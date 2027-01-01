export function isMediaVolumeLocked(): boolean {
  return (
    typeof document !== "undefined" &&
    typeof CSS !== "undefined" &&
    CSS.supports("selector(:volume-locked)") &&
    document.createElement("audio").matches(":volume-locked")
  );
}
