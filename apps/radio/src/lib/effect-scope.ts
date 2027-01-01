import { Cause, Effect, Exit, Fiber, Scope } from "effect";

export type ScopedValue<A> = {
  readonly value: A;
  readonly release: () => void;
};

export function acquireScopedSync<A, E>(
  acquire: Effect.Effect<A, E, Scope.Scope>
): ScopedValue<A> {
  const scope = Scope.makeUnsafe();
  const exit = Effect.runSyncExit(Scope.provide(acquire, scope));
  if (Exit.isFailure(exit)) {
    const error = Cause.squash(exit.cause);
    const cleanup = Cause.isAsyncFiberError(error)
      ? Fiber.interrupt(error.fiber).pipe(
          Effect.andThen(Scope.close(scope, exit))
        )
      : Scope.close(scope, exit);
    Effect.runFork(cleanup);
    throw error;
  }
  let released = false;
  return {
    release: () => {
      if (released) {
        return;
      }
      released = true;
      Effect.runFork(Scope.close(scope, Exit.void));
    },
    value: exit.value,
  };
}
