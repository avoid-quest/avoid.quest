import type {
  ChainModulation,
  OpenDawChain,
  OpenDawHost,
} from "@avoid.quest/media/opendaw";
import type { EffectsHost, Insert, MixEffect } from "@avoid.quest/media/player";
import { Effect, Equal } from "effect";

/** Where openDAW runs the effects of a mix, for Node's modulators. */
export interface Places {
  /** The engine of an effect; the newest while it moves from one to another. */
  readonly of: (effectId: string) => ChainModulation | undefined;
  /** Tells whenever effects have another place, until you call what it gives. */
  readonly follow: (listener: () => void) => () => void;
}

/** The effects of one channel. */
interface Chain {
  readonly insert: OpenDawChain;
  effectIds: ReadonlySet<string>;
  place: ChainModulation | undefined;
}

const idsOf = (effects: readonly MixEffect[]): readonly string[] =>
  effects.flatMap(({ chains = [], id }) => [
    id,
    ...chains.flatMap((chain) => idsOf(chain.effects)),
  ]);

/** The same effects, and where they run. */
export const withPlaces = (
  openDaw: OpenDawHost
): { readonly host: EffectsHost; readonly places: Places } => {
  const chains = new Set<Chain>();
  const listeners = new Set<() => void>();
  const tell = (): void => {
    for (const listener of listeners) {
      listener();
    }
  };
  const look = (): void => {
    let isNews = false;
    for (const chain of chains) {
      const place = chain.insert.modulation();
      isNews ||=
        place?.host !== chain.place?.host ||
        place?.soundId !== chain.place?.soundId;
      chain.place = place;
    }
    if (isNews) {
      tell();
    }
  };
  const watch = Effect.fnUntraced(function* (insert: OpenDawChain) {
    const chain: Chain = { effectIds: new Set(), insert, place: undefined };
    chains.add(chain);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        chains.delete(chain);
        if (chain.place) {
          tell();
        }
      })
    );
    const set: Insert["set"] = (next) => {
      const before = chain.effectIds;
      chain.effectIds = new Set(idsOf(next.effects));
      insert.set(next);
      if (chain.place && !Equal.equals(before, chain.effectIds)) {
        tell();
      }
    };
    return { ...insert, set };
  });
  return {
    host: {
      controls: openDaw.controls,
      open: (around) => {
        const onChange = (): void => {
          around.onChange();
          look();
        };
        return Effect.map(
          openDaw.open({ ...around, onChange }),
          ({ insert }) => ({ insert: Effect.flatMap(insert, watch) })
        );
      },
    },
    places: {
      follow: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      of: (effectId) =>
        [...chains].findLast(
          ({ effectIds, place }) => place && effectIds.has(effectId)
        )?.place,
    },
  };
};
