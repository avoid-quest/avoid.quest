/**
 * Lets the tests' fake browser stand in for Web MIDI and for time: the
 * controller's timers run on its frames and `now()`.
 */
import type { MidiAccessLike, MidiInputLike } from "@avoid.quest/media/midi";
import { Clock, Duration, Effect } from "effect";

import { acquireScopedSync } from "@/lib/effect-scope";

import { createMidiControl as create } from "./midi-control";

export type MidiBrowserInput = {
  device: {
    id: string;
    manufacturer: string;
    name: string;
    state: "connected" | "disconnected";
    type: "input";
  };
  subscribe: (listener: (data: Uint8Array) => void) => () => void;
};
export type MidiBrowserAccess = {
  inputs: () => readonly MidiBrowserInput[];
  subscribeStateChange: (listener: () => void) => () => void;
};
export type MidiBrowserAdapter = {
  cancelFrame: (frameId: number) => void;
  isSupported: () => boolean;
  now: () => number;
  requestAccess: () => Promise<MidiBrowserAccess>;
  requestFrame: (callback: () => void) => number;
  subscribePermission: (
    listener: (permission: "denied" | "granted" | "prompt") => void
  ) => () => void;
};

type MessageListener = Parameters<MidiInputLike["addEventListener"]>[1];

const inputs = new WeakMap<MidiBrowserInput, MidiInputLike>();
function inputOf(input: MidiBrowserInput): MidiInputLike {
  const known = inputs.get(input);
  if (known) {
    return known;
  }
  const stops = new Map<MessageListener, () => void>();
  const made: MidiInputLike = {
    addEventListener: (_type, listener) => {
      stops.set(
        listener,
        input.subscribe((data) => listener({ data }))
      );
    },
    get id() {
      return input.device.id;
    },
    get manufacturer() {
      return input.device.manufacturer;
    },
    get name() {
      return input.device.name;
    },
    removeEventListener: (_type, listener) => stops.get(listener)?.(),
    get state() {
      return input.device.state;
    },
  };
  inputs.set(input, made);
  return made;
}

function accessOf(access: MidiBrowserAccess): MidiAccessLike {
  const stops = new Map<(event: unknown) => void, () => void>();
  return {
    addEventListener: (_type, listener) => {
      stops.set(
        listener,
        access.subscribeStateChange(() => listener({}))
      );
    },
    get inputs() {
      return new Map(
        access.inputs().map((input) => [input.device.id, inputOf(input)])
      );
    },
    removeEventListener: (_type, listener) => stops.get(listener)?.(),
  };
}

function clockOf(browser: MidiBrowserAdapter): Clock.Clock {
  const nanos = () => BigInt(Math.round(browser.now() * 1e6));
  return {
    currentTimeMillis: Effect.sync(() => browser.now()),
    currentTimeMillisUnsafe: () => browser.now(),
    currentTimeNanos: Effect.sync(nanos),
    currentTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    sleep: (duration) =>
      Effect.callback((resume) => {
        const due = browser.now() + Duration.toMillis(duration);
        const first = browser.now();
        let frame = 0;
        const wait = () => {
          // The first frame counts as time passing: a frame is never sooner than 1 ms.
          if (browser.now() >= due || (due - first <= 1 && frame !== 0)) {
            resume(Effect.void);
            return;
          }
          frame = browser.requestFrame(wait);
        };
        wait();
        return Effect.sync(() => browser.cancelFrame(frame));
      }),
  };
}

type Options = Parameters<typeof create>[0];
export const createMidiControl = (
  options: Omit<Options, "browser"> & { browser: MidiBrowserAdapter }
) => {
  const wrapped = new WeakMap<MidiBrowserAccess, MidiAccessLike>();
  const { browser } = options;
  return acquireScopedSync(
    create({
      ...options,
      browser: {
        isSupported: () => browser.isSupported(),
        requestAccess: async () => {
          const access = await browser.requestAccess();
          const known = wrapped.get(access) ?? accessOf(access);
          wrapped.set(access, known);
          return known;
        },
        subscribePermission: (listener) =>
          browser.subscribePermission(listener),
      },
    }).pipe(Effect.provideService(Clock.Clock, clockOf(browser)))
  ).value;
};
export type {
  MidiControlChange,
  MidiMappingPersistence,
  PersistedMidiControl,
} from "./midi-control";
