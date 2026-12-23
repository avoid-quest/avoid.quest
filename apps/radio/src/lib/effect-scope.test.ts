import { describe, expect, test } from "bun:test";

import { Effect } from "effect";

import { acquireScopedSync } from "./effect-scope";

const resource = (events: string[], name: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      events.push(`acquire ${name}`);
      return name;
    }),
    () => Effect.sync(() => events.push(`release ${name}`))
  );

describe("acquireScopedSync", () => {
  test("returns the value and runs its finalizers on release, synchronously", () => {
    const events: string[] = [];
    const scoped = acquireScopedSync(resource(events, "meter"));

    expect(scoped.value).toBe("meter");
    expect(events).toEqual(["acquire meter"]);

    scoped.release();
    expect(events).toEqual(["acquire meter", "release meter"]);
  });

  test("closes the scope and rethrows when acquisition fails", () => {
    const events: string[] = [];
    const failure = new Error("no context");

    expect(() =>
      acquireScopedSync(
        resource(events, "node").pipe(Effect.andThen(Effect.fail(failure)))
      )
    ).toThrow(failure);
    expect(events).toEqual(["acquire node", "release node"]);
  });

  test("closes the scope and rethrows when acquisition throws", () => {
    const events: string[] = [];

    expect(() =>
      acquireScopedSync(
        resource(events, "node").pipe(
          Effect.andThen(
            Effect.sync(() => {
              throw new Error("boom");
            })
          )
        )
      )
    ).toThrow("boom");
    expect(events).toEqual(["acquire node", "release node"]);
  });

  test("releases only once", () => {
    const events: string[] = [];
    const scoped = acquireScopedSync(resource(events, "session"));

    scoped.release();
    scoped.release();
    expect(events).toEqual(["acquire session", "release session"]);
  });

  test("interrupts an async acquisition fiber and runs its cancellation handler before closing the scope", async () => {
    const events: string[] = [];
    let resumeLate: ((effect: Effect.Effect<string>) => void) | undefined;

    const asyncAcquire = resource(events, "early").pipe(
      Effect.andThen(
        Effect.callback<string>((resume) => {
          resumeLate = resume;
          return Effect.sync(() => {
            events.push("cancel callback");
          });
        })
      ),
      Effect.andThen(
        Effect.sync(() => {
          events.push("continuation ran");
          return "done";
        })
      )
    );

    expect(() => acquireScopedSync(asyncAcquire)).toThrow();
    await Promise.resolve();
    resumeLate?.(Effect.succeed("late"));
    await Promise.resolve();

    expect(events).toEqual([
      "acquire early",
      "cancel callback",
      "release early",
    ]);
  });
});
