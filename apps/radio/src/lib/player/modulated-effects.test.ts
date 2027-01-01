import { expect, mock, test } from "bun:test";

import type {
  ChainModulation,
  ModulationHost,
  OpenDawChain,
  OpenDawHost,
} from "@avoid.quest/media/opendaw";
import type { MixEffect } from "@avoid.quest/media/player";
import { Effect, Exit, Scope } from "effect";

import { standIn } from "@/lib/test-values";

import { withPlaces } from "./modulated-effects";

const engine = (): ModulationHost => standIn<ModulationHost>({});
const echo = (id: string): MixEffect => ({ enabled: true, id, type: "Delay" });

/** openDAW as far as it is asked here: the test says where each channel runs. */
const setUp = async () => {
  const scope = Scope.makeUnsafe();
  const around = { onChange: (): void => undefined };
  const given = mock((_effects: readonly MixEffect[]) => undefined);
  const node = standIn<AudioNode>({});
  const openDaw: OpenDawHost = {
    controls: () => ({}),
    open: ({ onChange }) => {
      around.onChange = onChange;
      return Effect.succeed({
        insert: Effect.sync((): OpenDawChain => {
          const { place } = next;
          return {
            input: node,
            modulation: () => place.now,
            output: node,
            set: ({ effects }) => given(effects),
            status: () => "running",
          };
        }),
      });
    },
  };
  const next: { place: { now?: ChainModulation } } = { place: {} };
  const told = mock(() => undefined);
  const { host, places } = withPlaces(openDaw);
  const { insert } = await Effect.runPromise(
    host
      .open({
        context: standIn<AudioContext>({}),
        onChange: told,
        onError: () => undefined,
        sound: () => undefined,
      })
      .pipe(Scope.provide(scope))
  );
  return {
    /** A channel with these effects. */
    add: async (...ids: string[]) => {
      const own = Scope.makeUnsafe();
      const place: { now?: ChainModulation } = {};
      next.place = place;
      const made = await Effect.runPromise(insert.pipe(Scope.provide(own)));
      const make = (effects: readonly MixEffect[]) =>
        made.set({ effects, tempo: 120, wet: 1 });
      const set = (...wanted: string[]) => make(wanted.map(echo));
      set(...ids);
      return {
        close: () => Effect.runPromise(Scope.close(own, Exit.void)),
        make,
        /** It runs there from now on. */
        run: (now: ChainModulation | undefined) => {
          place.now = now;
          around.onChange();
        },
        set,
      };
    },
    given,
    places,
    told,
  };
};

test("finds the engine of an effect, also when it moves, until its channel goes", async () => {
  const { add, given, places, told } = await setUp();
  const heard = mock(() => undefined);
  const stop = places.follow(heard);
  const deck = await add("echo", "hall");
  expect(given).toHaveBeenLastCalledWith([echo("echo"), echo("hall")]);
  expect(places.of("echo")).toBeUndefined();

  const first = { host: engine(), soundId: "seat-0" };
  deck.run(first);
  expect([places.of("echo"), places.of("hall")]).toEqual([first, first]);
  expect(places.of("ech")).toBeUndefined();
  expect(heard).toHaveBeenCalledTimes(1);
  // Something else about it is new, which the player hears of and nobody else.
  deck.run({ ...first });
  expect([heard, told].map(({ mock: { calls } }) => calls.length)).toEqual([
    1, 2,
  ]);
  const second = { host: engine(), soundId: "seat-0" };
  deck.run(second);
  expect(places.of("echo")?.host).toBe(second.host);
  expect(heard).toHaveBeenCalledTimes(2);

  deck.set("hall");
  expect(places.of("echo")).toBeUndefined();
  expect(heard).toHaveBeenCalledTimes(3);
  stop();
  deck.run(undefined);
  expect(places.of("hall")).toBeUndefined();
  expect(heard).toHaveBeenCalledTimes(3);
  deck.run(first);
  await deck.close();
  expect(places.of("hall")).toBeUndefined();
});

test("tells when effects of a channel that runs come and go", async () => {
  const { add, places } = await setUp();
  const found: unknown[] = [];
  const deck = await add("echo");
  const place = { host: engine(), soundId: "seat-0" };
  deck.run(place);
  places.follow(() => {
    found.push([places.of("echo"), places.of("hall")]);
  });
  deck.set("echo");
  expect(found).toEqual([]);
  deck.set("echo", "hall");
  deck.set("hall");
  await deck.close();
  expect(found).toEqual([
    [place, place],
    [undefined, place],
    [undefined, undefined],
  ]);
  const quiet = await add("echo");
  quiet.set("hall");
  await quiet.close();
  expect(found).toHaveLength(3);
});

test("finds an effect in a branch of another one", async () => {
  const { add, places } = await setUp();
  const deck = await add();
  deck.make([
    {
      chains: [{ effects: [echo("inner")], id: "branch" }],
      enabled: true,
      id: "split",
      type: "AudioEffectComposite",
    },
  ]);
  const place = { host: engine(), soundId: "seat-0" };
  deck.run(place);
  expect(places.of("inner")).toBe(place);
  expect(places.of("split")).toBe(place);
  expect(places.of("branch")).toBeUndefined();
});

test("while an effect moves to another channel, the new one counts", async () => {
  const { add, places } = await setUp();
  const [old, now] = [await add("echo"), await add("echo")];
  const [one, two] = ["seat-0", "seat-1"].map((soundId) => ({
    host: engine(),
    soundId,
  }));
  old.run(one);
  expect(places.of("echo")?.soundId).toBe("seat-0");
  now.run(two);
  expect(places.of("echo")?.soundId).toBe("seat-1");
});
