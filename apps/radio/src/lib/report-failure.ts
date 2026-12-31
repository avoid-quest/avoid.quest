import { captureError } from "@avoid.quest/error";

/** For the `catch` of what nobody waits for: tells Sentry that `operation` failed. */
export const reportFailureOf =
  (operation: string, tags?: Record<string, string>) =>
  (error: unknown): void => {
    captureError(error, { operation, surface: "ui", tags });
  };
