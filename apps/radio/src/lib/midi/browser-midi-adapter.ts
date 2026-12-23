import { requestMidiAccess } from "@avoid.quest/media/midi";
import { Effect, Result } from "effect";

import type { MidiBrowserAdapter } from "./midi-control";

export function createBrowserMidiAdapter(): MidiBrowserAdapter {
  return {
    isSupported: () =>
      typeof navigator !== "undefined" &&
      typeof navigator.requestMIDIAccess === "function",
    async requestAccess() {
      const result = await Effect.runPromise(
        Effect.result(requestMidiAccess({ sysex: false }))
      );
      if (Result.isFailure(result)) {
        throw new Error(result.failure.message);
      }
      return result.success;
    },
    subscribePermission(listener) {
      if (typeof navigator === "undefined" || !("permissions" in navigator)) {
        return () => undefined;
      }
      let cancelled = false;
      let status: PermissionStatus | null = null;
      const handleChange = () => {
        if (!cancelled && status) {
          listener(status.state);
        }
      };
      const queryDescriptor: PermissionDescriptor & { sysex: boolean } = {
        name: "midi",
        sysex: false,
      };
      navigator.permissions
        .query(queryDescriptor)
        .then((nextStatus) => {
          if (cancelled) {
            return;
          }
          status = nextStatus;
          listener(nextStatus.state);
          nextStatus.addEventListener("change", handleChange);
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
        status?.removeEventListener("change", handleChange);
      };
    },
  };
}
