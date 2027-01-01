export const abortReason = (signal: AbortSignal): Error =>
  signal.reason instanceof Error
    ? signal.reason
    : new DOMException("Aborted", "AbortError");

export function runUntilAbort<T>(
  run: () => Promise<T>,
  signal: AbortSignal | undefined
): Promise<T> {
  if (!signal) {
    return run();
  }
  if (signal.aborted) {
    return Promise.reject(abortReason(signal));
  }
  const running = async () => await run();
  // oxlint-disable-next-line promise/avoid-new -- Safari before 17.4 has no Promise.withResolvers.
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(abortReason(signal));
    signal.addEventListener("abort", abort, { once: true });
    void running()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}
