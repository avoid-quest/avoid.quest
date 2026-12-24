import type { ModulationHost } from "@avoid.quest/media/opendaw";

import { createNativeModulationSession } from "@/lib/node-graph/modulation-native";
import type {
  NativeDestination,
  NativeModulationSession,
  NativeModulationSpec,
} from "@/lib/node-graph/modulation-native";

import type { Places } from "./modulated-effects";

/**
 * openDAW's modulators for effects that run on several of its engines. The first engine has them all,
 * and tells the screen where they are. Each other one has copies of those that it needs.
 */
export const createSessionsOn =
  (engines: Places): typeof createNativeModulationSession =>
  (first, onValue) => {
    const main = createNativeModulationSession(first, onValue);
    const others = new Map<ModulationHost, NativeModulationSession>();
    let specs: readonly NativeModulationSpec[] = [];
    let destinations: readonly NativeDestination[] = [];
    /** Which modulators each other engine has. */
    let copies = new Map<ModulationHost, ReadonlySet<string>>();
    const all = () => [main, ...others.values()];

    const reset = (id: string): void => {
      for (const session of all()) {
        session.reset(id);
      }
    };
    const bind = (): void => {
      const places = new Map<ModulationHost, NativeDestination[]>([
        [first, []],
      ]);
      for (const destination of destinations) {
        const place = engines.of(destination.target.effectId);
        if (place) {
          const there = places.get(place.host) ?? [];
          there.push({ ...destination, soundId: place.soundId });
          places.set(place.host, there);
        }
      }
      for (const [host, session] of others) {
        if (!places.has(host)) {
          others.delete(host);
          session.dispose();
        }
      }
      const before = copies;
      copies = new Map();
      const isNew = new Set<string>();
      for (const [host, there] of places) {
        if (host === first) {
          main.sync(specs, there);
          continue;
        }
        const needed = new Set(there.map(({ source }) => source));
        const session =
          others.get(host) ??
          createNativeModulationSession(host, () => undefined);
        others.set(host, session);
        session.sync(
          specs.filter(({ id }) => needed.has(id)),
          there
        );
        copies.set(host, needed);
        for (const id of needed) {
          if (!before.get(host)?.has(id)) {
            isNew.add(id);
          }
        }
      }
      // Each engine counts by itself, so a modulator starts on all of them at once.
      for (const id of isNew) {
        reset(id);
      }
    };
    const stop = engines.follow(bind);

    return {
      dispatch: () => {
        for (const session of all()) {
          session.dispatch();
        }
      },
      dispose: () => {
        stop();
        for (const session of all()) {
          session.dispose();
        }
        others.clear();
      },
      frame: (values, amounts, coupled) => {
        main.frame(values, amounts, coupled);
        for (const session of others.values()) {
          session.frame(values, amounts);
        }
      },
      reset,
      sync: (nodes, next) => {
        specs = nodes;
        destinations = next ?? [];
        bind();
      },
    };
  };
