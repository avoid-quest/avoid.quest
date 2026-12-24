// A knob, the keyboard's way: focus and a key
const turn = async (label, key) => {
  const k = [...document.querySelectorAll("[role=slider]")].find((e) => (e.getAttribute("aria-label") || "").startsWith(label));
  if (!k) return "no " + label; k.focus(); k.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400)); return k.getAttribute("aria-label") + " = " + (k.getAttribute("aria-valuetext") || k.getAttribute("aria-valuenow"));
};
