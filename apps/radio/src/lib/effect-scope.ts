import { Cause, Effect, Exit, Fiber, Scope } from "effect";

/** A value acquired in its own scope, and the call that closes that scope. */
export type ScopedValue<A> = {
  readonly value: A;
  /** Closes the scope once; later calls do nothing. */
  readonly release: () => void;
};

/**
 * Runs a synchronous scoped acquisition in a fresh scope, for imperative
 * owners (a class, a React effect) that hold the value until they release it.
 *
 * If acquisition fails (or suspends asynchronously), any running fiber is
 * interrupted and registered finalizers run before the error is rethrown, so
 * no fiber or scope leaks. Release runs the finalizers at once; any that must
 * wait (interrupting a fiber) finish in the background.
 */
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
