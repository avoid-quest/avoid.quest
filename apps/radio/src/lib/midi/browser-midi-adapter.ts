import {
  type MidiAccessLike,
  type MidiInputLike,
  type MidiMessageEventLike,
  requestMidiAccess,
} from "@avoid.quest/audio/midi";
import { Effect } from "effect";

import type {
  MidiBrowserAccess,
  MidiBrowserAdapter,
  MidiBrowserInput,
} from "./midi-control";

function wrapInput(input: MidiInputLike): MidiBrowserInput {
  return {
    get device() {
      const state: "connected" | "disconnected" =
        input.state === "disconnected" ? "disconnected" : "connected";
      return {
        id: input.id,
        manufacturer: input.manufacturer ?? "",
        name: input.name ?? "Unknown MIDI Device",
        state,
        type: "input" as const,
      };
    },
    subscribe(listener) {
      const handleMessage = (event: MidiMessageEventLike) => {
        if (event.data) {
          listener(Uint8Array.from(event.data));
        }
      };
      input.addEventListener("midimessage", handleMessage);
      return () => input.removeEventListener("midimessage", handleMessage);
    },
  };
}

function wrapAccess(access: MidiAccessLike): MidiBrowserAccess {
  return {
    inputs: () => [...access.inputs.values()].map(wrapInput),
    subscribeStateChange(listener) {
      access.addEventListener("statechange", listener);
      return () => access.removeEventListener("statechange", listener);
    },
  };
}

export function createBrowserMidiAdapter(): MidiBrowserAdapter {
  let nextFallbackFrameId = 1;
  const fallbackTimers = new Map<number, ReturnType<typeof setTimeout>>();

  return {
    cancelFrame(frameId) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameId);
        return;
      }
      const timer = fallbackTimers.get(frameId);
      if (timer !== undefined) {
        clearTimeout(timer);
        fallbackTimers.delete(frameId);
      }
    },
    isSupported: () =>
      typeof navigator !== "undefined" &&
      typeof navigator.requestMIDIAccess === "function",
    now: () => performance.now(),
    async requestAccess() {
      const access = await Effect.runPromise(
        requestMidiAccess({ sysex: false }).pipe(
          Effect.catchTag("AudioMidiError", (error) =>
            Effect.fail(new Error(error.message))
          )
        )
      );
      return wrapAccess(access);
    },
    requestFrame(callback) {
      if (typeof requestAnimationFrame === "function") {
        return requestAnimationFrame(callback);
      }
      const frameId = nextFallbackFrameId;
      nextFallbackFrameId += 1;
      const timer = setTimeout(() => {
        fallbackTimers.delete(frameId);
        callback();
      }, 16);
      fallbackTimers.set(frameId, timer);
      return frameId;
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
