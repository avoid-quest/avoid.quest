import { AppError, toAppError } from "@avoid.quest/error";
import type { AppErrorInit } from "@avoid.quest/error";
import { Cause, Effect } from "effect";
import type { z } from "zod";

/**
 * A server function's last word on failure: its own AppErrors pass through,
 * and anything else, defects included, reaches the user as `fallback`.
 */
export const failAs = (fallback: Omit<AppErrorInit, "cause">) =>
  Effect.catchCause((cause) =>
    Effect.fail(toAppError(Cause.squash(cause), fallback))
  );

export const SEARCH_FAILED = {
  category: "dependency",
  expected: false,
  safeMessage: "Search failed",
  status: 500,
} satisfies Omit<AppErrorInit, "cause" | "code">;

export function validateServerInput<T>(schema: z.ZodType<T>) {
  return (input: unknown): T => {
    const result = schema.safeParse(input);
    if (!result.success) {
      throw new AppError({
        category: "validation",
        code: "INVALID_SERVER_INPUT",
        safeMessage: result.error.message,
      });
    }
    return result.data;
  };
}
