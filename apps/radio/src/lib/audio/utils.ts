import { detectSinkIdCapabilities } from "@avoid.quest/media/routing";

export function isSinkIdSupported(): boolean {
  return detectSinkIdCapabilities().audioContextSetSinkId;
}

export function isMediaElementSinkIdSupported(): boolean {
  return detectSinkIdCapabilities().mediaElementSetSinkId;
}

export function safeDisconnect(
  node: AudioNode | null,
  _context?: string
): void {
  if (!node) {
    return;
  }
  try {
    node.disconnect();
  } catch (error) {
    if (error instanceof DOMException && error.name === "InvalidAccessError") {
      return;
    }
    throw error;
  }
}

export function safeDisconnectFrom(
  source: AudioNode | null,
  destination: AudioNode,
  _context: string
): void {
  if (!source) {
    return;
  }

  try {
    source.disconnect(destination);
  } catch (error) {
    if (error instanceof DOMException && error.name === "InvalidAccessError") {
      return;
    }
    throw error;
  }
}
