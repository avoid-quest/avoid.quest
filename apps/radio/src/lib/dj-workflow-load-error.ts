/** The DJ module graph could not load. Recovery requires a new document. */
// @effect-diagnostics-next-line extendsNativeError:off -- dynamic import failure caught by React ErrorBoundary outside Effect
export class DjWorkflowLoadError extends Error {
  readonly userMessage =
    "Couldn't load DJ mode. Reload to try again. Reloading stops playback.";

  constructor(cause: unknown) {
    super("DJ mode could not load", { cause });
    this.name = "DjWorkflowLoadError";
  }
}
